import { lazy, Suspense, type FormEvent, type KeyboardEvent, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom'
import { useAppUser } from '@/app/appOutletContext'
import { cn } from '@/lib/utils'
import { canonicalArea, onCategorySelection, readCategorySelection, writeCategorySelection } from '@/shared/area/category-selection'
import { apiClient } from '../../shared/api'
import { readInboxDraft, writeInboxDraft } from '@/shared/api/inboxDraftStorage'
import { formatChatListTime, chatListReplyStatus } from '../../shared/format'
import { markTtfcNavStart, reportTtfcFirstConversations } from '@/shared/perf/ttfc'
import {
  isInboxRealtimeConnected,
  onInboxInvalidated,
  onInboxPush,
  onInboxRealtimeStatus,
} from '@/shared/realtime/inboxRealtime'
import { notify } from '@/shared/notify'
import { leadStageDot } from '@/shared/leadStageTone'
import {
  PERMISSION,
  userCanCreateContacts,
  userCanUpdateContacts,
  userHasPermission,
} from '@/shared/auth/permissions'
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock, ClockAlert, EllipsisVertical, ExternalLink,
  Gauge, Hourglass, LockKeyhole, MessageCircle, PanelRight, Pencil, Star, Tags, Timer, Type, UserRound, UserRoundPlus, X,
} from 'lucide-react'
import type { PaletteAction } from '@/shared/ui/shell/CommandPalette'
import { ChatReadingContext } from '@/shared/theme/chatReading'
import { WaCommandPalette } from '@/shared/ui/shell/WaRail'
import { InboxWorkspace, InboxDensityButton } from './InboxWorkspace'
import { WaSidebar } from '@/shared/ui/shell/WaSidebar'
import {
  WaMainPane,
  WaMainHeader,
  WaMainFooter,
} from '@/shared/ui/shell/WaMainPane'
import { WaEmptyPane } from '@/shared/ui/shell/WaEmptyPane'
import { WaBackButton } from '@/shared/ui/shell/WaBackLink'
import { Button } from '@/shared/ui/shadcn/button'
import { formatContactName } from '../contacts/contactName'
import { type AttributeFieldDefinition } from '../contacts/contactFormUtils'
import { BulkContactActionsDialog } from '../contacts/BulkContactActionsDialog'
import { useOpenContactChat } from '../contacts/openContactChat'
import {
  categoryLabel,
  useCategoryScope,
  withCategoryQuery,
  type CategoryOption,
} from '@/shared/area/useCategoryScope'
import { SegmentFilterSelect } from '../segments/SegmentFilterSelect'
import { SegmentBadge } from '../segments/SegmentBadge'
import { ChatMessageBubble } from './ChatMessageBubble'
import { ChatTimelineDateMarker, ChatTimelineEventMarker } from './ChatTimelineMarker'
import { buildChatTimeline } from './buildChatTimeline'
import { ConversationBadges } from './ConversationBadges'
import { InboxAssigneePicker, type ConversationAssignee } from './InboxAssigneePicker'
import { InboxAssignableSegmentsPicker } from './InboxAssignableSegmentsPicker'
import { InboxAssignSheet } from './InboxAssignSheet'
import { InboxChatActionsDialog } from './InboxChatActionsDialog'
import { InboxLeadStatusPicker, type LeadStatusOption } from './InboxLeadStatusPicker'
import { InboxLeadStatusSheet } from './InboxLeadStatusSheet'
import { groupAssignableSegments } from './assignableSegmentsUi'
import { InboxAssociatePaymentDialog } from './InboxAssociatePaymentDialog'
import { InboxContactSheet } from './InboxContactSheet'
import { areaLabel } from '../admin/areaLabels'
import { InboxSendTemplateDialog } from './InboxSendTemplateDialog'
import { InboxScheduledMessagesDialog } from './InboxScheduledMessagesDialog'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/shared/ui/shadcn/context-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/shadcn/popover'
const ConversationsSummaryPane = lazy(() => import('./ConversationsSummaryPane').then((m) => ({ default: m.ConversationsSummaryPane })))
import { InboxComposeBar, type InboxComposeBarHandle, type ReplyToMessage } from './InboxComposeBar'
import { InboxChatDropZone } from './InboxChatDropZone'
import { InboxGuideExample } from './InboxGuideExample'
import type { InboxReplyAttachment } from './InboxAttachment'
import { InboxDateRangeFilter, INBOX_DATE_PRESETS, type InboxDateRange } from './InboxDateRangeFilter'
import { InboxSaveViewButton, InboxSavedViewShortcuts } from './InboxSavedViews'
import { useInboxSavedViews } from './useInboxSavedViews'
import { useInboxGuide } from './useInboxGuide'
import { InboxMessageScroller, type InboxMessageScrollerHandle } from './InboxMessageScroller'
import {
  chatActionsFromDetail,
  chatActionsFromListItem,
  type ChatActionsContext,
} from './inboxChatActions'
import { InboxAlertsCenter } from './InboxAlertsCenter'
import { useAssignedInboxBrowserNotify } from './useAssignedInboxBrowserNotify'
import { chatDisplayName, chatSecondaryLabel, displayPhoneNumber, isContactPhone } from './whatsappIdentity'
import { leadScoreLabel, leadScoreTone } from './leadScore'
import { useConfirmDialog } from '@/shared/ui/ConfirmDialog'

function InboxSegmentSummary({ items }: { items: Array<{ slug: string; label: string; color: string }> }) {
  const visible = 3
  return <div className="inbox-row-segments contact-segment-chips" aria-label="Segmentos">
    {items.slice(0, visible).map(item => <SegmentBadge key={item.slug} colorKey={item.color} className="inbox-chat-segment">{item.label}</SegmentBadge>)}
    {items.length > visible ? <Popover><PopoverTrigger asChild>
      <button type="button" className="inbox-filter-chip" aria-label={'Ver los ' + items.length + ' segmentos'}>+{items.length - visible}</button>
    </PopoverTrigger><PopoverContent align="start" className="w-64 max-h-64 overflow-y-auto">
      <p className="mb-2 text-sm font-medium">Todos los segmentos</p>
      <div className="contact-segment-chips">{items.map(item => <SegmentBadge key={item.slug} colorKey={item.color}>{item.label}</SegmentBadge>)}</div>
    </PopoverContent></Popover> : null}
  </div>
}

const chatFilterRowClass = 'inbox-chat-filter-pills inbox-chat-filter-pills--row contact-filter-pills segment-filter-chips'

function InboxChatFilterChip({ active, children, className, onClick }: {
  active: boolean
  children: ReactNode
  className?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={cn(
        'inbox-chat-pill contact-filter-pill text-[11px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
        active && 'is-active',
        className,
      )}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function InboxGuideButton({ label, onClick }: {
  label: string
  onClick: (trigger: HTMLButtonElement) => void
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      title={label}
      aria-label={label}
      onClick={(event) => onClick(event.currentTarget)}
    >
      <CircleHelp size={20} strokeWidth={1.75} />
    </Button>
  )
}

const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000
const WINDOW_MAX_BUCKETS = [2, 6, 12, 24] as const
type WindowMaxFilter = (typeof WINDOW_MAX_BUCKETS)[number] | null

function parseWindowMaxFilter(raw: string | null): WindowMaxFilter {
  const n = Number(raw ?? '')
  return WINDOW_MAX_BUCKETS.includes(n as (typeof WINDOW_MAX_BUCKETS)[number])
    ? (n as WindowMaxFilter)
    : null
}

/** Horas enteras restantes de la ventana 24h (ceil); null si cerrada o sin dato. */
function windowRemainingHoursLabel(
  open: boolean,
  lastUserMessageAt: string | null | undefined,
): string | null {
  if (!open || !lastUserMessageAt) return null
  const t = new Date(lastUserMessageAt).getTime()
  if (Number.isNaN(t)) return null
  const remainingMs = SESSION_WINDOW_MS - (Date.now() - t)
  if (remainingMs <= 0) return null
  const hours = Math.max(1, Math.ceil(remainingMs / (60 * 60 * 1000)))
  return `${hours}h`
}

type AssignContext = {
  conversationId: number
  heading: string
  phone: string
  assignedUserId: number | null
  returnToActions?: boolean
}

type LeadStatusContext = {
  contactId: number
  conversationId: number | null
  heading: string
  phone: string
  leadStatusId: number | null
  leadStatusLabel: string | null
  category?: string | null
  returnToActions?: boolean
}

const INBOX_POLL_MS = 8000
/** Con conexión en vivo: resincronización de seguridad (solo si hubo cambios). */
const INBOX_LIVE_RESYNC_MS = 60000
const DETAIL_CACHE_MAX = 20

function readInboxListCache(cacheKey: string): InboxListResult | null {
  try {
    const raw = sessionStorage.getItem(cacheKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as InboxListResult
    return parsed?.items ? parsed : null
  } catch {
    return null
  }
}

function writeInboxListCache(cacheKey: string, list: InboxListResult) {
  try {
    sessionStorage.setItem(cacheKey, JSON.stringify(list))
  } catch {
    /* cuota llena: seguir sin caché */
  }
}
/** Agrupa recargas de lista cuando la vista tiene filtros que solo resuelve el servidor. */
const LIST_PUSH_RELOAD_MS = 1200
const SEARCH_DEBOUNCE_MS = 300

function segmentLabel(slug: string, segments: SegmentOption[]): string {
  return segments.find((s) => s.slug === slug)?.label ?? slug
}

function segmentColorKey(slug: string, segments: SegmentOption[]): string {
  return segments.find((s) => s.slug === slug)?.color_key ?? 'slate'
}

function LeadScoreBadge({ score }: { score: number }) {
  const label = leadScoreLabel(score)
  const tone = leadScoreTone(score)
  if (!label || !tone) return null
  return (
    <span
      className={`inbox-lead-score-badge inbox-lead-score-badge--${tone}`}
      title="Calificación del lead"
    >
      {label}
    </span>
  )
}

function InboxWhatsAppIcon({ size = 13 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
    >
      <path d="M20.5 3.5A11.8 11.8 0 0 0 2 17.7L.4 23.6l6-1.6A11.8 11.8 0 0 0 20.5 3.5ZM12 21.4a9.7 9.7 0 0 1-5-1.4l-.4-.2-3.6.9 1-3.5-.3-.4A9.8 9.8 0 1 1 12 21.4Zm5.4-7.3c-.3-.2-1.7-.8-2-.9-.2-.1-.4-.2-.6.1l-.9 1.1c-.2.2-.3.2-.6.1a8 8 0 0 1-3.9-3.4c-.3-.5.3-.4.9-1.6.1-.2 0-.4 0-.6l-.9-2.1c-.2-.5-.5-.4-.7-.4H7.9c-.2 0-.5.1-.7.3-.3.3-1 1-1 2.4s1 2.7 1.2 2.9c.1.2 2 3.1 4.9 4.4 1.8.8 2.5.9 3.4.8.5-.1 1.7-.7 1.9-1.4.2-.7.2-1.3.1-1.4l-.3-.3Z" />
    </svg>
  )
}

/** Misma etiqueta de categoría que el resto de la app, con prefijo Equipo. */
function inboxTeamLabel(
  lineProgram: string | null | undefined,
  categories: CategoryOption[],
): string | null {
  const slug = String(lineProgram ?? '').trim().toLowerCase()
  if (!slug || slug === 'general') return null
  const label = categoryLabel(slug, categories)
  return `Equipo ${label}`
}

function ContactSummary({ detail, heading, segments, education, onEdit }: {
  detail: InboxDetail; heading: string; segments: SegmentOption[]; education: boolean; onEdit: () => void
}) {
  const user = useAppUser()
  const { contact, conversation: chat, meta_ad: ad } = detail
  const canEdit = chat.contact_id ? userCanUpdateContacts(user) : userCanCreateContacts(user)
  const crmUrl = import.meta.env.VITE_MALI_ONE_CRM_URL?.trim()
  const identity = chatSecondaryLabel(chat.phone, chat.wa_username)
  const end = detail.user_service_window_ends_at
  const fields = [
    ['Asesor del chat', chat.assigned_user_label || 'Sin asignar'],
    ['Línea', chat.line_label || chat.line_program || chat.line_display_phone],
    ['Ventana de atención', !detail.user_service_window_open ? 'Cerrada' : end
      ? 'Abierta hasta ' + new Date(end).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' }) : 'Abierta'],
    ['Último mensaje recibido', chat.last_user_message_at && new Date(chat.last_user_message_at).toLocaleString('es-PE')],
    ['Estado del lead', contact?.lead_status?.label],
    ['Anuncio', ad?.display_name || ad?.headline],
  ]
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 text-sm [overflow-wrap:anywhere]">
      <div className="space-y-2">
        <div className="flex size-12 items-center justify-center rounded-full bg-accent-soft font-semibold text-accent">
          {inboxInitials(heading, chat.phone)}
        </div>
        <h3 className="text-base font-semibold">{heading}</h3>
        {identity !== heading && <p>{identity}</p>}
        {contact?.lead_score ? <LeadScoreBadge score={contact.lead_score} /> : null}
        {canEdit && <Button size="sm" variant="outline" onClick={onEdit}>
          <Pencil size={14} /> {chat.contact_id ? 'Editar contacto' : 'Añadir contacto'}
        </Button>}
      </div>
      <dl className="space-y-3 border-t border-line pt-4">
        {fields.map(([label, value]) => value ? <div key={label}>
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="mt-1 font-medium">{value}</dd>
        </div> : null)}
      </dl>
      {!!contact?.segment_slugs?.length && <div className="space-y-2">
        <h4 className="text-xs text-muted">Segmentos</h4>
        <div className="flex flex-wrap gap-1">
          {contact.segment_slugs.map(slug => (
            <SegmentBadge key={slug} colorKey={segmentColorKey(slug, segments)} className="inbox-chat-segment">{segmentLabel(slug, segments)}</SegmentBadge>
          ))}
        </div>
      </div>}
      {education && user?.canManageLeads && crmUrl && /^https?:\/\//i.test(crmUrl) && (
        <a href={crmUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 font-medium text-accent">
          Abrir CRM Educación en MALI ONE <ExternalLink size={15} />
        </a>
      )}
    </div>
  )
}

/** El ciclo según MALI ONE, de solo lectura (fase 5: ONE es el CRM). */
type OneCycleSummary = {
  cover_label?: string | null
  stage_slug?: string
  stage_label: string
  advisor_label: string | null
  closed_at: string | null
  /** Lo cerró la migración a ONE por inactividad: el asesor lo puede retomar. */
  can_resume?: boolean
  next_action_type: string | null
  next_action_at: string | null
  payment_review_pending: boolean
  ficha_url: string | null
}

const PROOF_STAGES = new Set(['promesa_de_compra', 'pago_reportado', 'venta_exitosa'])

const ONE_NEXT_ACTION: Record<string, string> = {
  primer_contacto: 'Primer contacto', reintento: 'Reintento', contacto_acordado: 'Contacto acordado',
  consultar_pago: 'Consultar el pago', completar_ficha: 'Completar ficha', observacion: 'Observación', otro: 'Otra tarea',
}

function oneCycleDetail(cycle: OneCycleSummary): string {
  if (cycle.closed_at) return 'Ciclo cerrado en ONE'
  if (cycle.cover_label) return `Titular: ${cycle.advisor_label}. Atiende: ${cycle.cover_label} por ausencia temporal.`
  if (cycle.payment_review_pending) return 'Pago en revisión de Caja'
  if (!cycle.next_action_type) return 'Sin próxima tarea'
  const when = cycle.next_action_at
    ? new Date(cycle.next_action_at).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', timeZone: 'America/Lima' })
    : ''
  return `Próxima: ${ONE_NEXT_ACTION[cycle.next_action_type] ?? cycle.next_action_type}${when ? ` · ${when}` : ''}`
}

function ProfileBlock({
  detail,
  segments,
  assignableSegments,
  canAssign,
  allowUnassign,
  assignees,
  assigneesLoading,
  assignSaving,
  leadStatusBusy,
  canSwitchLine,
  lineSwitchBusy,
  onSwitchLine,
  onAssigneeOpenChange,
  onAssign,
  onLeadStatus,
  onStartAttention,
  onAssociatePayment,
  paymentLinkLabel = null,
  oneCycle = null,
  onResumeOne,
  resumingOne = false,
  needsAssociatePayment = false,
  needsStartAttention = false,
  onSegmentsChanged,
  onOpenContact,
  onBack,
  actions,
  categoryOptions = [],
}: {
  detail: InboxDetail
  segments: SegmentOption[]
  assignableSegments: SegmentOption[]
  canAssign: boolean
  allowUnassign: boolean
  assignees: ConversationAssignee[]
  assigneesLoading: boolean
  assignSaving: boolean
  leadStatusBusy: boolean
  canSwitchLine: boolean
  lineSwitchBusy: boolean
  onSwitchLine: () => void
  onAssigneeOpenChange: (open: boolean) => void
  onAssign: (assignedUserId: number | null) => boolean | Promise<boolean>
  onLeadStatus: (statusId: number) => boolean | Promise<boolean>
  onStartAttention: () => boolean | Promise<boolean>
  onAssociatePayment?: () => void
  paymentLinkLabel?: string | null
  oneCycle?: OneCycleSummary | null
  onResumeOne?: () => void
  resumingOne?: boolean
  needsAssociatePayment?: boolean
  needsStartAttention?: boolean
  onSegmentsChanged: () => void
  onOpenContact: () => void
  onBack?: () => void
  actions?: ReactNode
  categoryOptions?: CategoryOption[]
}) {
  const user = useAppUser()
  const canManageLeads = Boolean(user?.canManageLeads)
  const contactId = detail.conversation.contact_id
  // Solo “iniciar” si no hay ciclo abierto. Ciclo cerrado (venta exitosa)
  // sigue mostrando su estado; no parecer “sin ciclo”.
  const cycleOpen = detail.contact?.lead_cycle_open === true
  const [expanded, setExpanded] = useState(false)
  const [assigneeOpen, setAssigneeOpen] = useState(false)
  const [statusOpen, setStatusOpen] = useState(false)
  const [segmentsOpen, setSegmentsOpen] = useState(false)
  const contactMode = contactId ? 'edit' : 'create'
  const contactActionLabel = contactId ? 'Editar contacto' : 'Añadir contacto'
  const canOpenContact = contactId
    ? userCanUpdateContacts(user)
    : userCanCreateContacts(user)
  const crmName = formatContactName(
    detail.contact?.name,
    detail.contact?.last_name,
  )
  const waAlias = String(detail.conversation.wa_profile_name ?? '').trim()
  const isWaAlias = !crmName && Boolean(waAlias || detail.conversation.wa_username)
  const heading = chatDisplayName({
    phone: detail.conversation.phone,
    contactName: crmName,
    profileName: waAlias,
    username: detail.conversation.wa_username,
  })
  const leadScore = detail.contact?.lead_score
  const leadStatusLabel = detail.contact?.lead_status?.label
  const leadStatusId = detail.contact?.lead_status?.id ?? null
  const category = detail.conversation.line_program || 'general'
  const lineName = detail.conversation.line_label
    || detail.conversation.line_program?.toUpperCase()
    || (detail.conversation.line_display_phone ? 'Línea de WhatsApp' : null)
  const assigneeName = detail.conversation.assigned_user_label?.trim() || 'Sin asignar'
  const teamLabel = inboxTeamLabel(detail.conversation.line_program, categoryOptions)
  const currentSlugs = detail.contact?.segment_slugs ?? []
  const assignableSlugSet = useMemo(
    () => new Set(assignableSegments.map((s) => s.slug)),
    [assignableSegments],
  )
  const categoryAssignable = useMemo(
    () =>
      groupAssignableSegments(assignableSegments, category).flatMap(([, segs]) => segs),
    [assignableSegments, category],
  )
  const activeAssignable = currentSlugs.filter((slug) => assignableSlugSet.has(slug))
  const readonlySlugs = currentSlugs.filter((slug) => !assignableSlugSet.has(slug))
  const showAssignableControl = Boolean(contactId) && categoryAssignable.length > 0

  const assigneeBlock = (
    <>
      <span className="inbox-chat-header-context-icon">
        <UserRound size={20} />
      </span>
      <span className="inbox-chat-header-context-copy">
        <span className="inbox-chat-header-context-label">Asesor asignado</span>
        <span className="inbox-chat-header-context-value">{assigneeName}</span>
        {teamLabel ? (
          <span className="inbox-chat-header-context-detail">{teamLabel}</span>
        ) : null}
      </span>
    </>
  )

  const statusPaymentDetail = paymentLinkLabel
    ? paymentLinkLabel
    : needsAssociatePayment
      ? 'Pendiente de pago'
      : null
  const statusBlock = (
    <>
      <span className="inbox-chat-header-context-icon" aria-hidden>
        <span className={`inline-block size-2.5 rounded-full ${leadStageDot(detail.contact?.lead_status?.slug)}`} />
      </span>
      <span className="inbox-chat-header-context-copy">
        <span className="inbox-chat-header-context-label">Estado del lead</span>
        <span className="inbox-chat-header-context-value">
          {leadStatusLabel ||
            (needsStartAttention ? 'Sin ciclo iniciado' : 'Sin estado')}
        </span>
        {statusPaymentDetail ? (
          <span className="inbox-chat-header-context-detail">
            {statusPaymentDetail}
          </span>
        ) : null}
      </span>
    </>
  )

  const segmentsSummary =
    activeAssignable.length > 0
      ? activeAssignable
          .slice(0, 2)
          .map((slug) => segmentLabel(slug, segments))
          .join(', ') +
        (activeAssignable.length > 2 ? ` +${activeAssignable.length - 2}` : '')
      : 'Sin segmentos asignables'

  return (
    <div className="inbox-chat-header-summary" data-expanded={expanded}>
      <section className="inbox-chat-header-customer-panel" aria-label="Cliente">
        {onBack ? (
          <WaBackButton onClick={onBack} label="Volver a chats" mobileOnly />
        ) : null}
        <Button className="inbox-header-expand" size="icon-sm" variant="ghost"
          aria-expanded={expanded} aria-label={expanded ? 'Contraer cabecera' : 'Ampliar cabecera'}
          onClick={() => setExpanded(value => !value)}>
          <ChevronDown size={17} className={expanded ? 'rotate-180' : ''} />
        </Button>
        <span className="inbox-chat-avatar inbox-chat-avatar--header" aria-hidden>
          {inboxInitials(heading, detail.conversation.phone)}
        </span>
        <div className="inbox-chat-header-identity">
          <span
            data-inbox-guide="chat-window"
            className={`inbox-chat-window-pill ${detail.user_service_window_open ? 'is-open' : 'is-closed'}`}
            title={
              detail.user_service_window_open
                ? 'Ventana de servicio abierta'
                : 'Ventana de servicio cerrada'
            }
          >
            {detail.user_service_window_open ? <Clock size={14} /> : <LockKeyhole size={18} />}
            {detail.user_service_window_open ? 'Abierta' : 'Cerrada'}
          </span>
          {canOpenContact ? (
            <button
              type="button"
              className="inbox-chat-header-customer is-interactive"
              title={contactActionLabel}
              aria-label={contactActionLabel}
              onClick={onOpenContact}
            >
              <span className="inbox-chat-heading-row">
                <span
                  role="heading"
                  aria-level={1}
                  className={`inbox-chat-heading${isWaAlias ? ' muted' : ''}`}
                >
                  {heading}
                </span>
                <span className="inbox-chat-contact-icon-btn" aria-hidden>
                  {contactMode === 'edit' ? <Pencil size={16} /> : <UserRoundPlus size={16} />}
                </span>
              </span>
              <span className="inbox-chat-person-phone">
                {chatSecondaryLabel(detail.conversation.phone)}
              </span>
            </button>
          ) : (
            <div className="inbox-chat-header-customer">
              <div className="inbox-chat-heading-row">
                <h1 className={`inbox-chat-heading${isWaAlias ? ' muted' : ''}`}>
                  {heading}
                </h1>
              </div>
              <p className="inbox-chat-person-phone">
                {chatSecondaryLabel(detail.conversation.phone)}
              </p>
            </div>
          )}
          {oneCycle ? (
            <p
              className={`inbox-chat-one-line${oneCycle.can_resume ? ' is-closed' : ''}`}
              aria-label="Ciclo en MALI ONE"
              title={oneCycleDetail(oneCycle)}
            >
              <span>
                {oneCycle.can_resume
                  ? `Cerrado en ONE por inactividad${oneCycle.advisor_label ? '' : ' · Asígnalo para retomarlo'}`
                  : `ONE · ${oneCycle.stage_label} · ${oneCycle.cover_label ? `Cubre ${oneCycle.cover_label} · Titular ${oneCycle.advisor_label}` : oneCycle.advisor_label || 'Sin asesor'}`}
              </span>
              {oneCycle.can_resume && oneCycle.advisor_label ? (
                <>
                  {' · '}
                  <button type="button" disabled={resumingOne} onClick={onResumeOne}>
                    {resumingOne ? 'Retomando…' : 'Retomar'}
                  </button>
                </>
              ) : null}
              {oneCycle.ficha_url ? (
                <>
                  {' · '}
                  <a href={oneCycle.ficha_url} target="_blank" rel="noreferrer">
                    Abrir ficha
                  </a>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
      </section>

      {canSwitchLine ? (
        <button
          type="button"
          className="inbox-chat-header-context inbox-chat-header-context--line is-interactive"
          aria-label="Cambiar de línea de atención"
          disabled={lineSwitchBusy}
          onClick={onSwitchLine}
        >
          <span className="inbox-chat-header-context-icon">
            <InboxWhatsAppIcon size={20} />
          </span>
          <span className="inbox-chat-header-context-copy">
            <span className="inbox-chat-header-context-label">Línea de atención</span>
            <span className="inbox-chat-header-context-value">{lineName || 'Sin línea'}</span>
            {detail.conversation.line_display_phone ? (
              <span className="inbox-chat-header-context-detail">
                {displayPhoneNumber(detail.conversation.line_display_phone)}
              </span>
            ) : null}
          </span>
        </button>
      ) : (
        <section
          className="inbox-chat-header-context inbox-chat-header-context--line"
          aria-label="Línea de atención"
        >
          <span className="inbox-chat-header-context-icon">
            <InboxWhatsAppIcon size={20} />
          </span>
          <span className="inbox-chat-header-context-copy">
            <span className="inbox-chat-header-context-label">Línea de atención</span>
            <span className="inbox-chat-header-context-value">{lineName || 'Sin línea'}</span>
            {detail.conversation.line_display_phone ? (
              <span className="inbox-chat-header-context-detail">
                {displayPhoneNumber(detail.conversation.line_display_phone)}
              </span>
            ) : null}
          </span>
        </section>
      )}

      {canAssign ? (
        <Popover
          open={assigneeOpen}
          onOpenChange={(open) => {
            setAssigneeOpen(open)
            onAssigneeOpenChange(open)
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inbox-chat-header-context inbox-chat-header-context--assignee is-interactive"
              aria-label="Cambiar asesor asignado"
            >
              {assigneeBlock}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-0 max-h-[70vh] overflow-hidden">
            <InboxAssigneePicker
              assignees={assignees}
              currentAssigneeId={detail.conversation.assigned_user_id}
              allowUnassign={allowUnassign}
              loading={assigneesLoading}
              busy={assignSaving}
              onSelect={(id) => {
                void Promise.resolve(onAssign(id)).then((ok) => {
                  if (ok) setAssigneeOpen(false)
                })
              }}
            />
          </PopoverContent>
        </Popover>
      ) : (
        <section
          className="inbox-chat-header-context inbox-chat-header-context--assignee"
          aria-label="Asesor asignado"
        >
          {assigneeBlock}
        </section>
      )}

      {contactId ? (
        <Popover open={statusOpen} onOpenChange={setStatusOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inbox-chat-header-context inbox-chat-header-context--lead-status is-interactive"
              aria-label="Cambiar estado del lead"
            >
              {statusBlock}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-0 max-h-[70vh] overflow-hidden">
            <InboxLeadStatusPicker
              currentStatusId={leadStatusId}
              busy={leadStatusBusy}
              needsStartAttention={needsStartAttention}
              needsAssociatePayment={needsAssociatePayment}
              closedStatusLabel={
                needsStartAttention && leadStatusLabel ? leadStatusLabel : null
              }
              onStartAttention={() =>
                void Promise.resolve(onStartAttention()).then((ok) => {
                  if (ok) setStatusOpen(false)
                })
              }
              onAssociatePayment={
                onAssociatePayment
                  ? () => {
                      setStatusOpen(false)
                      onAssociatePayment()
                    }
                  : undefined
              }
              cycleOpen={cycleOpen}
              onSelect={(id) => {
                void Promise.resolve(onLeadStatus(id)).then((ok) => {
                  if (ok) setStatusOpen(false)
                })
              }}
            />
          </PopoverContent>
        </Popover>
      ) : null}

      {showAssignableControl && contactId ? (
        <Popover open={segmentsOpen} onOpenChange={setSegmentsOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inbox-chat-header-context inbox-chat-header-context--segments is-interactive"
              aria-label="Cambiar segmentos asignables"
            >
              <span className="inbox-chat-header-context-icon" aria-hidden>
                <Tags size={16} />
              </span>
              <span className="inbox-chat-header-context-copy">
                <span className="inbox-chat-header-context-label">Segmentos</span>
                <span className="inbox-chat-header-context-value">{segmentsSummary}</span>
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 p-2 max-h-[70vh] overflow-y-auto">
            <InboxAssignableSegmentsPicker
              contactId={contactId}
              category={category}
              assignableSegments={assignableSegments}
              currentSegmentSlugs={currentSlugs}
              accordion={false}
              onChanged={onSegmentsChanged}
            />
          </PopoverContent>
        </Popover>
      ) : null}

      {actions ? (
        <div className="inbox-chat-header-toolbar">{actions}</div>
      ) : null}

      <div className="inbox-chat-header-meta">
        <ConversationBadges
          status={detail.conversation.status}
          showBot
          assignedUserLabel={detail.conversation.assigned_user_label}
          hideAssignee
          archived={Boolean(detail.conversation.archived)}
          unanswered={!detail.conversation.last_user_message_at}
        />
        {leadScore ? (
          <p className="inbox-chat-lead-meta">
            <LeadScoreBadge score={leadScore} />
          </p>
        ) : null}
        {detail.meta_ad ? (
          <p className="inbox-chat-sub muted">
            Anuncio:{' '}
            {canManageLeads ? (
              <Link to={`/leads/meta-ctwa/${detail.meta_ad.id}`}>
                {detail.meta_ad.display_name ?? 'Anuncio'}
              </Link>
            ) : (
              (detail.meta_ad.display_name ?? 'Anuncio')
            )}
          </p>
        ) : null}
        {detail.contact?.other_area_fichas &&
        detail.contact.other_area_fichas.length > 0 ? (
          <p className="inbox-chat-sub muted">
            También tiene ficha en:{' '}
            {detail.contact.other_area_fichas
              .map((ficha) => areaLabel(ficha.area))
              .join(', ')}
          </p>
        ) : null}
        {readonlySlugs.length > 0 ? (
          <span
            className="contact-segment-chips contact-segment-chips--header"
            role="group"
            aria-label="Segmentos"
          >
            {readonlySlugs.map((slug) => (
              <SegmentBadge
                key={slug}
                colorKey={segmentColorKey(slug, segments)}
                className="inbox-chat-segment inbox-chat-segment--header"
              >
                {segmentLabel(slug, segments)}
              </SegmentBadge>
            ))}
          </span>
        ) : null}
      </div>
    </div>
  )
}


type SegmentOption = {
  id?: number
  category?: string
  slug: string
  label: string
  color_key: string
  assignment_group?: string | null
}

type InboxListItem = {
  id: number
  phone: string | null
  whatsapp_user_id: string | null
  recipient: string
  last_message_at: string | null
  unread_message_count?: number | null
  inbox_unread: boolean
  conversation_status: string | null
  assigned_user_id: number | null
  assigned_user_label: string | null
  automation_touched_at: string | null
  contact_name: string
  wa_profile_name: string | null
  wa_username: string | null
  contact_lead_score: number | null
  contact_segment_slugs: string[]
  preview: string
  conversation_tags: string[]
  is_virtual: boolean
  contact_id: number | null
  matched_message_id: number | null
  user_service_window_open: boolean
  last_user_message_at: string | null
  last_outbound_message_at: string | null
  archived: boolean
  line_label?: string | null
  line_display_phone?: string | null
  line_program?: string | null
}

type InboxListResult = {
  items: InboxListItem[]
  total_count: number
  total_exact?: boolean
  page: number
  pages: number
  unread_count: number
  archived_count: number
  ai_area_enabled: boolean
  can_assign_conversations: boolean
  segments: SegmentOption[]
  assignable_segments: SegmentOption[]
  categories: Array<{ slug: string; label: string }>
  filters: {
    q: string
    qm: boolean
    chat: 'all' | 'unread' | 'bot' | 'human' | 'mine' | 'unassigned' | 'unanswered' | 'archived' | 'archived_auto' | 'archived_manual'
    window_max: WindowMaxFilter
    from: string | null
    to: string | null
    range: InboxDateRange
    applied_from: string | null
    applied_to: string | null
    segment_slugs: string[]
    include_none: boolean
    exclude_segment_slugs: string[]
    categories: string[]
    line_id: number | null
    assignee_ids?: number[]
    exclude_assignee_ids?: number[]
    status_ids?: number[]
    exclude_status_ids?: number[]
  }
}

type InboxLineOption = {
  id: number
  label: string
  phone: string | null
  category: string
  category_label: string
}

const BULK_NATIVE_ATTR_SLUGS = new Set(['dni', 'email', 'correo'])

type InboxMessageReaction = {
  emoji: string
  direction: 'inbound' | 'outbound'
}

type InboxTimelineEvent = {
  id: string
  created_at: string
  label: string
  action?: 'view_scheduled'
}

type InboxMessage = {
  id: number
  direction: string
  body_text: string | null
  message_type: string
  created_at: string
  is_ai: boolean
  has_downloadable_media: boolean
  reaction?: InboxMessageReaction | null
  reply_to?: { message_id: number; preview: string; outbound: boolean } | null
  delivery?: {
    status: 'scheduled' | 'pending' | 'sent' | 'delivered' | 'read' | 'failed'
    label: string
    retryable?: boolean
  } | null
  scheduled_at?: string | null
  sender_label?: string | null
  media_preview?: { url: string; mime?: string | null } | null
  campaign_preview?: {
    headerText: string
    headerMediaType: string | null
    headerMediaUrl: string | null
    bodyText: string
    footerText: string
    buttons: { type: string; text: string; url: string }[]
  } | null
  campaign_id?: number | null
  interactive_buttons?: { id: string; title: string }[]
}

type InboxDetail = {
  conversation: {
    id: number
    phone: string | null
    whatsapp_user_id: string | null
    recipient: string
    status: string
    last_message_at: string | null
    last_user_message_at?: string | null
    inbox_unread: boolean
    archived?: boolean
    contact_id: number | null
    wa_profile_name: string | null
    wa_username: string | null
    assigned_user_id: number | null
    assigned_user_label: string | null
    automation_touched_at: string | null
    whatsapp_line_id?: number | null
    line_label?: string | null
    line_display_phone?: string | null
    line_program?: string | null
  }
  contact: {
    name: string | null
    last_name: string | null
    phone: string
    email: string | null
    dni: string | null
    lead_score: number | null
    lead_status: { id: number; slug: string; label: string } | null
    lead_cycle_id?: number | null
    lead_cycle_open?: boolean
    lead_cycle_assigned_user_id?: number | null
    segment_slugs: string[]
    other_area_fichas?: { area: string; contact_id: number }[]
  } | null
  meta_ad: {
    id: number
    display_name: string | null
    headline: string | null
    source_url: string | null
  } | null
  messages: InboxMessage[]
  events: InboxTimelineEvent[]
  tags: string[]
  has_older_messages?: boolean
  has_newer_messages?: boolean
  can_reply: boolean
  reply_blocked_reason: '24h' | 'bot_mode' | null
  user_service_window_open: boolean
  user_service_window_ends_at: string | null
  ai_area_enabled: boolean
  can_assign_conversations: boolean
}

type InboxOlderMessagesResult = {
  messages: InboxMessage[]
  events: InboxTimelineEvent[]
  has_older_messages: boolean
  has_newer_messages: boolean
}

type InboxConversationUpdates = {
  messages: InboxMessage[]
  has_newer_messages: boolean
  message_reactions: { id: number; reaction: InboxMessageReaction | null }[]
  message_deliveries: { id: number; delivery: InboxMessage['delivery'] }[]
  events: InboxTimelineEvent[]
  conversation: {
    last_message_at: string | null
    last_user_message_at: string | null
    status: string
    inbox_unread: boolean
    archived: boolean
    assigned_user_id: number | null
    assigned_user_label: string | null
    automation_touched_at: string | null
  }
  can_reply: boolean
  reply_blocked_reason: '24h' | 'bot_mode' | null
  user_service_window_open: boolean
  user_service_window_ends_at: string | null
  /** Solo Educación: ciclo vigente (la etapa puede cambiar desde ONE o Prospectia). */
  lead?: {
    lead_cycle_id: number
    lead_cycle_open: boolean
    lead_score: number | null
    lead_status: { id: number; slug: string; label: string } | null
  } | null
}

function normalizeInboxChatParam(
  raw: string | null,
): InboxListResult['filters']['chat'] {
  const chat = raw || 'all'
  // Legacy: «Nuevo» unificado en «Sin asignar».
  if (chat === 'new') return 'unassigned'
  return chat as InboxListResult['filters']['chat']
}

/**
 * ¿La fila recibida en tiempo real pertenece a la vista actual?
 * `null` = filtro que solo el servidor resuelve (búsqueda, fechas, segmentos…): recargar.
 */
function pushRowMatchesView(
  row: InboxListItem,
  filters: InboxListResult['filters'],
  userId: number,
): boolean | null {
  if (
    filters.q ||
    filters.window_max != null ||
    filters.line_id != null ||
    filters.segment_slugs.length > 0 ||
    filters.include_none ||
    (filters.exclude_segment_slugs?.length ?? 0) > 0 ||
    (filters.range !== 'default' && filters.range !== 'all') ||
    filters.chat === 'unanswered'
  )
    return null
  if (filters.categories.length > 0) {
    if (!row.line_program) return null
    if (!filters.categories.includes(row.line_program)) return false
  }
  const hasUser = row.last_user_message_at != null
  const active = !row.archived && hasUser
  const status = (row.conversation_status ?? '').trim().toLowerCase()
  switch (filters.chat) {
    case 'archived':
      return row.archived || !hasUser
    case 'archived_auto':
      return !hasUser
    case 'archived_manual':
      return row.archived && hasUser
    case 'unread':
      return active && row.inbox_unread
    case 'bot':
      return active && status === 'bot'
    case 'human':
      return active && status === 'human'
    case 'mine':
      return active && row.assigned_user_id === userId
    case 'unassigned':
      return active && row.assigned_user_id == null
    default:
      return active
  }
}

/** Mismo orden que el API: no leídos primero, luego último mensaje. */
function compareInboxRows(a: InboxListItem, b: InboxListItem): number {
  if (a.inbox_unread !== b.inbox_unread) return a.inbox_unread ? -1 : 1
  return (b.last_message_at ?? '').localeCompare(a.last_message_at ?? '')
}

function applyInboxPushRow(
  prev: InboxListResult,
  row: InboxListItem,
  matches: boolean,
  unreadChanged: boolean,
): InboxListResult {
  const old = prev.items.find((item) => item.id === row.id)
  let unread = prev.unread_count ?? 0
  if (old ? old.inbox_unread !== row.inbox_unread : unreadChanged) {
    unread += row.inbox_unread ? 1 : -1
  }
  let items = prev.items
  let total = prev.total_count
  if (!matches) {
    if (old) {
      items = items.filter((item) => item.id !== row.id)
      total -= 1
    }
  } else if (old) {
    items = items.map((item) =>
      item.id === row.id ? { ...row, matched_message_id: item.matched_message_id } : item,
    )
    if (prev.page === 1) items = [...items].sort(compareInboxRows)
  } else if (prev.page === 1) {
    items = [...items, row].sort(compareInboxRows)
    total += 1
  }
  return {
    ...prev,
    items,
    total_count: Math.max(0, total),
    unread_count: Math.max(0, unread),
  }
}

function isYmdDateParam(raw: string | null): raw is string {
  return Boolean(raw && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim()))
}

function inboxSearchMessagesParam(searchParams: URLSearchParams): boolean {
  const raw = (searchParams.get('qm') ?? '').trim().toLowerCase()
  return raw === '1' || raw === 'true' || raw === 'yes'
}

/** Alineado con API: 4 chars texto / 3 dígitos teléfono. */
function inboxSearchMayScanMessages(q: string, qm: boolean): boolean {
  if (!qm) return false
  const trimmed = q.trim()
  if (!trimmed) return false
  const digitsOnly = trimmed.replace(/\D/g, '')
  const compact = trimmed.replace(/[\s\-()+]/g, '')
  if (digitsOnly.length > 0 && compact === digitsOnly) return digitsOnly.length >= 3
  return trimmed.length >= 4
}

/** Asesor y estado del lead, a incluir o excluir; 0 = sin asignar / sin estado. */
const INBOX_ID_FILTER_KEYS = ['assignee', 'exclude_assignee', 'status', 'exclude_status'] as const
const INBOX_PAIRED_PARAM = {
  segment: 'exclude_segment', exclude_segment: 'segment',
  assignee: 'exclude_assignee', exclude_assignee: 'assignee',
  status: 'exclude_status', exclude_status: 'status',
} as const

function inboxApiQuery(searchParams: URLSearchParams, extra?: { msg?: number }): string {
  const qs = new URLSearchParams()
  const q = searchParams.get('q')
  if (q) qs.set('q', q)
  if (q && inboxSearchMessagesParam(searchParams)) qs.set('qm', '1')
  const chat = normalizeInboxChatParam(searchParams.get('chat'))
  if (chat !== 'all') qs.set('chat', chat)
  const windowMax = parseWindowMaxFilter(searchParams.get('window_max'))
  if (windowMax != null) qs.set('window_max', String(windowMax))
  const from = searchParams.get('from')
  const to = searchParams.get('to')
  const hasFrom = isYmdDateParam(from)
  const hasTo = isYmdDateParam(to)
  if (hasFrom) qs.set('from', from.trim())
  if (hasTo) qs.set('to', to.trim())
  const range = inboxDateRangeParam(searchParams)
  if (!hasFrom && !hasTo && range !== 'default') qs.set('range', range)
  searchParams.getAll('segment').forEach((slug) => qs.append('segment', slug))
  searchParams.getAll('exclude_segment').forEach((slug) => qs.append('exclude_segment', slug))
  for (const key of INBOX_ID_FILTER_KEYS) searchParams.getAll(key).forEach((id) => qs.append(key, id))
  searchParams.getAll('category').forEach((slug) => qs.append('category', slug))
  const line = Number(searchParams.get('line') ?? '')
  if (Number.isInteger(line) && line > 0) qs.set('line', String(line))
  const page = Math.max(1, Number(searchParams.get('page') ?? '1') || 1)
  if (page > 1) qs.set('page', String(page))
  if (extra?.msg) qs.set('msg', String(extra.msg))
  const value = qs.toString()
  return value ? `?${value}` : ''
}

function parseInboxLineParam(raw: string | null): number | null {
  const n = Number(raw ?? '')
  if (!Number.isInteger(n) || n <= 0) return null
  return n
}

function inboxLineLabel(line: InboxLineOption): string {
  const parts = [line.label]
  if (line.phone) parts.push(line.phone)
  return parts.filter(Boolean).join(' · ') || 'Línea'
}

function inboxDateRangeParam(searchParams: URLSearchParams): InboxDateRange {
  const range = searchParams.get('range')?.trim().toLowerCase()
  if (range === 'all' || range === '7d' || range === '30d' || range === 'custom') return range
  return 'default'
}

function inboxDateKeyFromParams(searchParams: URLSearchParams): string {
  const from = isYmdDateParam(searchParams.get('from'))
    ? searchParams.get('from')!.trim()
    : ''
  const to = isYmdDateParam(searchParams.get('to'))
    ? searchParams.get('to')!.trim()
    : ''
  if (from || to) return `custom\n${from}\n${to}`
  return inboxDateRangeParam(searchParams)
}

function inboxDateKeyFromResult(filters: InboxListResult['filters']): string {
  if (filters.range === 'custom') {
    if (!filters.from && !filters.to) return 'custom'
    return `custom\n${filters.from ?? ''}\n${filters.to ?? ''}`
  }
  return filters.range
}

function inboxSegmentTokens(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort()
}

function inboxSegmentKey(values: string[]): string {
  return inboxSegmentTokens(values).join('\0')
}

function inboxFilterKeyFromParams(searchParams: URLSearchParams): string {
  const q = (searchParams.get('q') ?? '').trim()
  const qm = q && inboxSearchMessagesParam(searchParams) ? '1' : ''
  const chat = normalizeInboxChatParam(searchParams.get('chat'))
  const windowMax = parseWindowMaxFilter(searchParams.get('window_max')) ?? ''
  const line = parseInboxLineParam(searchParams.get('line')) ?? ''
  const segments = inboxSegmentKey(searchParams.getAll('segment'))
  const excluded = inboxSegmentKey(searchParams.getAll('exclude_segment'))
  const ids = INBOX_ID_FILTER_KEYS.map((key) => inboxSegmentKey(searchParams.getAll(key))).join('\n')
  return `${q}\n${qm}\n${chat}\n${windowMax}\n${line}\n${inboxDateKeyFromParams(searchParams)}\n${segments}\n${excluded}\n${ids}`
}

function inboxFilterKeyFromResult(filters: InboxListResult['filters']): string {
  const segments = [...filters.segment_slugs]
  if (filters.include_none) segments.push('__none__')
  const windowMax = filters.window_max ?? ''
  const line = filters.line_id ?? ''
  const qm = filters.q && filters.qm ? '1' : ''
  const ids = [filters.assignee_ids, filters.exclude_assignee_ids, filters.status_ids, filters.exclude_status_ids]
    .map((values) => inboxSegmentKey((values ?? []).map(String))).join('\n')
  return `${filters.q}\n${qm}\n${filters.chat}\n${windowMax}\n${line}\n${inboxDateKeyFromResult(filters)}\n${inboxSegmentKey(segments)}\n${inboxSegmentKey(filters.exclude_segment_slugs ?? [])}\n${ids}`
}

function inboxInitials(contactName: string, phone: string | null): string {
  const name = contactName.trim()
  if (!phone && name === 'Usuario de WhatsApp') return 'WA'
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean)
    if (parts.length >= 2) {
      return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase().slice(0, 2)
    }
    return name.slice(0, 2).toUpperCase()
  }
  if (!phone) return 'WA'
  const digits = phone.replace(/\D/g, '')
  return digits.slice(-2) || '?'
}

function listPreviewText(preview: string): string {
  return preview.trim() || 'Sin mensajes'
}

function isArchivedChatFilter(
  chat: InboxListResult['filters']['chat'],
): boolean {
  return (
    chat === 'archived' ||
    chat === 'archived_auto' ||
    chat === 'archived_manual'
  )
}

function mergeMessageReactions(
  messages: InboxMessage[],
  patches: { id: number; reaction: InboxMessageReaction | null }[],
): InboxMessage[] {
  if (!patches.length) return messages
  const patchMap = new Map(patches.map((patch) => [patch.id, patch.reaction]))
  return messages.map((message) =>
    patchMap.has(message.id)
      ? { ...message, reaction: patchMap.get(message.id) ?? null }
      : message,
  )
}

function mergeMessageDeliveries(
  messages: InboxMessage[],
  patches: { id: number; delivery: InboxMessage['delivery'] }[],
): InboxMessage[] {
  if (!patches.length) return messages
  const patchMap = new Map(patches.map((patch) => [patch.id, patch.delivery]))
  return messages.map((message) =>
    patchMap.has(message.id)
      ? { ...message, delivery: patchMap.get(message.id) ?? null }
      : message,
  )
}

function mergeTimelineEvents(
  prev: InboxTimelineEvent[],
  incoming: InboxTimelineEvent[],
): InboxTimelineEvent[] {
  if (!incoming.length) return prev
  const known = new Set(prev.map((event) => event.id))
  const merged = [...prev]
  for (const event of incoming) {
    if (!known.has(event.id)) merged.push(event)
  }
  merged.sort((a, b) => {
    const at = new Date(a.created_at).getTime()
    const bt = new Date(b.created_at).getTime()
    return at - bt || a.id.localeCompare(b.id)
  })
  return merged
}

function maxAuditId(events: InboxTimelineEvent[]): bigint {
  let max = BigInt(0)
  for (const event of events) {
    try {
      const id = BigInt(event.id)
      if (id > max) max = id
    } catch {
      // ignore malformed ids
    }
  }
  return max
}

function sortInboxMessages(messages: InboxMessage[]): InboxMessage[] {
  return [...messages].sort((a, b) => {
    const aEcho = a.id < 0
    const bEcho = b.id < 0
    if (aEcho !== bEcho) return aEcho ? 1 : -1
    return a.id - b.id
  })
}

function echoMessageType(file: File): string {
  const mime = file.type.toLowerCase()
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return 'document'
}

function messageReplyPreview(message: InboxMessage): string {
  const text = message.body_text?.trim()
  if (text) return text.length > 120 ? `${text.slice(0, 120)}…` : text
  const mt = message.message_type.toLowerCase()
  if (mt === 'image') return 'Imagen'
  if (mt === 'video') return 'Video'
  if (mt === 'audio' || mt === 'voice') return 'Audio'
  if (mt === 'document') return 'Documento'
  if (mt === 'campaign') return 'Campaña'
  return 'Mensaje'
}

/** Páginas visibles del paginador: 1, 2, 3, …, N (con vecinos del actual). */
function chatListPageItems(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 5) {
    return Array.from({ length: total }, (_, i) => i + 1)
  }
  const show = new Set<number>([1, total])
  for (let p = current - 1; p <= current + 1; p++) {
    if (p >= 1 && p <= total) show.add(p)
  }
  if (current <= 3) {
    show.add(2)
    show.add(3)
    show.add(4)
  }
  if (current >= total - 2) {
    show.add(total - 1)
    show.add(total - 2)
    show.add(total - 3)
  }
  const sorted = [...show].sort((a, b) => a - b)
  const out: Array<number | 'ellipsis'> = []
  let prev = 0
  for (const p of sorted) {
    if (prev > 0 && p - prev > 1) out.push('ellipsis')
    out.push(p)
    prev = p
  }
  return out
}

type ServiceReplyLine = {
  id: number
  category?: string | null
  category_label?: string | null
  label: string
  phone?: string | null
  replyCount: number
  freeAllowance: number
  billableCount: number
  usdAmount: number
  penAmount: number
}

type ServiceReplyQuota = {
  monthLabel: string
  lines: ServiceReplyLine[]
}

type ServiceReplyGroup = {
  key: string
  title: string
  lines: ServiceReplyLine[]
}

function serviceReplyMonthTitle(label: string): string {
  if (!label) return 'Referencial'
  return `${label.charAt(0).toUpperCase()}${label.slice(1)} · referencial`
}

function serviceReplyNote(line: ServiceReplyLine): string {
  if (line.billableCount <= 0) return `de ${line.freeAllowance.toLocaleString('es-PE')}`
  const extra = line.billableCount.toLocaleString('es-PE')
  const soles = line.penAmount.toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return `${extra} de más · S/ ${soles}`
}

function groupServiceReplyLines(lines: ServiceReplyLine[]): ServiceReplyGroup[] | null {
  if (!lines.some((line) => line.category_label)) return null
  const order: string[] = []
  const map = new Map<string, ServiceReplyGroup>()
  for (const line of lines) {
    const key = line.category || line.category_label || ''
    const title = line.category_label || 'General'
    let group = map.get(key)
    if (!group) {
      group = { key, title, lines: [] }
      map.set(key, group)
      order.push(key)
    }
    group.lines.push(line)
  }
  return order.map((key) => map.get(key)!)
}

function ServiceReplyLineRow({
  line,
  bordered,
  fallbackLabel,
}: {
  line: ServiceReplyLine
  bordered?: boolean
  fallbackLabel: string
}) {
  return (
    <li
      className={`flex items-start justify-between gap-3 px-3 py-2${bordered ? ' border-t border-line' : ''}`}
    >
      <span className="min-w-0">
        <span className="block text-sm">{line.label || fallbackLabel}</span>
        {line.phone ? <span className="mt-0.5 block text-xs text-muted">{line.phone}</span> : null}
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-sm tabular-nums">{line.replyCount.toLocaleString('es-PE')}</span>
        <span className="block text-xs text-muted">{serviceReplyNote(line)}</span>
      </span>
    </li>
  )
}

function ServiceReplyQuotaList({ lines }: { lines: ServiceReplyLine[] }) {
  const groups = groupServiceReplyLines(lines)
  if (!groups) {
    return (
      <ul>
        {lines.map((line, index) => (
          <ServiceReplyLineRow
            key={`${line.id}-${line.label}`}
            line={line}
            bordered={index > 0}
            fallbackLabel="Respuestas"
          />
        ))}
      </ul>
    )
  }
  return (
    <ul>
      {groups.map((group, groupIndex) => (
        <li key={group.key} className={groupIndex > 0 ? 'border-t border-line' : undefined}>
          <p className="px-3 pt-2.5 pb-1 text-xs font-medium text-muted">{group.title}</p>
          <ul>
            {group.lines.map((line) => (
              <ServiceReplyLineRow
                key={`${line.id}-${line.label}`}
                line={line}
                fallbackLabel="Línea"
              />
            ))}
          </ul>
        </li>
      ))}
    </ul>
  )
}

const CHAT_SKELETON_BUBBLES = [
  { side: 'in', size: 'a' },
  { side: 'out', size: 'b' },
  { side: 'in', size: 'c' },
  { side: 'out', size: 'd' },
  { side: 'in', size: 'b' },
] as const

function ChatLoadingSkeleton() {
  return (
    <div className="inbox-chat-skeleton" role="status" aria-busy="true">
      <span className="sr-only">Cargando chat…</span>
      <header className="inbox-chat-header">
        <span className="inbox-chat-skeleton__avatar" />
        <span className="inbox-chat-skeleton__who">
          <span className="inbox-chat-skeleton__bar inbox-chat-skeleton__bar--name" />
          <span className="inbox-chat-skeleton__bar inbox-chat-skeleton__bar--sub" />
        </span>
      </header>
      <div className="inbox-chat-body">
        <div className="chat-thread--inbox">
          {CHAT_SKELETON_BUBBLES.map((bubble, index) => (
            <div
              key={index}
              className={`chat-bubble-wrap chat-bubble-wrap--${bubble.side} inbox-chat-skeleton__wrap--${bubble.size}`}
            >
              <span className="inbox-chat-skeleton__bubble" />
            </div>
          ))}
        </div>
      </div>
      <footer className="inbox-compose">
        <span className="inbox-chat-skeleton__compose" />
      </footer>
    </div>
  )
}

export function ConversationsInboxPage() {
  const user = useAppUser()
  if (!user) return null
  const access = user.businessAccess
  const cacheKey = `wa_inbox_list:${JSON.stringify([
    user.id, user.loginLogId, user.area, user.isMaster, user.roleSlug,
    access?.mode, [...(access?.lineIds ?? [])].sort(),
    [...(access?.programIds ?? [])].sort(), access?.categorySlugs?.slice().sort(),
  ])}`
  return <ConversationsInbox key={cacheKey} cacheKey={cacheKey} />
}

function ConversationsInbox({ cacheKey }: { cacheKey: string }) {
  markTtfcNavStart()
  const { id: idParam } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const user = useAppUser()
  const canSendTemplate = userHasPermission(user, PERMISSION.TEMPLATES_SEND_FROM_CHAT)
  const { confirm, confirmWithReason, confirmDialog } = useConfirmDialog()
  const categoryScope = useCategoryScope()
  const { openContactChat, linePickerDialog, busy: openChatBusy } = useOpenContactChat({
    categoryQuery: categoryScope.query,
  })
  const openContactChatRef = useRef(openContactChat)
  openContactChatRef.current = openContactChat
  const [list, setList] = useState<InboxListResult | null>(null)
  const detailCacheRef = useRef(new Map<number, InboxDetail>())
  const [inboxLines, setInboxLines] = useState<InboxLineOption[]>([])
  const [authorizedOpenLines, setAuthorizedOpenLines] = useState<InboxLineOption[]>([])
  const [serviceReplies, setServiceReplies] = useState<ServiceReplyQuota | null>(null)
  const [detail, setDetail] = useState<InboxDetail | null>(null)
  const [error, setError] = useState('')
  const replyDrafts = useRef(new Map<string, { text: string }>())
  const [, refreshReplyDraft] = useState(0)
  const [replyExtras, setReplyExtras] = useState<Record<string, {
    file: InboxReplyAttachment | null
    quote: ReplyToMessage | null
  }>>({})
  const [sendingDraft, setSendingDraft] = useState<{
    key: string
    edit: { text: string } | undefined
  } | null>(null)
  const sendingReply = sendingDraft != null
  const [searchInput, setSearchInput] = useState(searchParams.get('q') ?? '')
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [loadingMessagePage, setLoadingMessagePage] = useState(false)
  const [selectedContactIds, setSelectedContactIds] = useState<Set<number>>(new Set())
  const [bulkAttrDefs, setBulkAttrDefs] = useState<AttributeFieldDefinition[]>([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkActionsOpen, setBulkActionsOpen] = useState(false)
  const [actionsOpen, setActionsOpen] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(false)
  const [scheduledMessagesOpen, setScheduledMessagesOpen] = useState(false)
  const [scheduledDraft, setScheduledDraft] = useState<typeof sendingDraft>(null)
  const schedulingReplyRef = useRef(false)
  const schedulingReply = scheduledDraft != null
  const [actionsContext, setActionsContext] = useState<ChatActionsContext | null>(null)
  const [contactSheetOpen, setContactSheetOpen] = useState(false)
  const [contactSheetMode, setContactSheetMode] = useState<'edit' | 'create'>('edit')
  const [contactSheetContactId, setContactSheetContactId] = useState<number | null>(null)
  const [contactSheetPhone, setContactSheetPhone] = useState('')
  const [contactSheetUserId, setContactSheetUserId] = useState<string | null>(null)
  const [contactSheetPrefillName, setContactSheetPrefillName] = useState('')
  const [contactSheetSaleMissing, setContactSheetSaleMissing] = useState<string[]>([])
  const [pendingSaleStatus, setPendingSaleStatus] = useState<{
    statusId: number
    contactId: number
    category: string
    conversationId: number | null
  } | null>(null)
  const [contactAttributes, setContactAttributes] = useState<{
    conversationId: number
    values: Record<string, string>
  } | null>(null)
  const [assigneePickerOpen, setAssigneePickerOpen] = useState(false)
  const [assignContext, setAssignContext] = useState<AssignContext | null>(null)
  const [leadStatusContext, setLeadStatusContext] = useState<LeadStatusContext | null>(
    null,
  )
  const [paymentContext, setPaymentContext] = useState<{
    cycleId: number
    contactId: number
    contactLabel?: string
    proofMessageId?: number
    referenceText?: string
    proofUrl?: string
  } | null>(null)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [paymentBusy, setPaymentBusy] = useState(false)
  const [detailPaymentLinkLabel, setDetailPaymentLinkLabel] = useState<
    string | null
  >(null)
  const [detailOneCycle, setDetailOneCycle] = useState<OneCycleSummary | null>(null)
  const [resumingOne, setResumingOne] = useState(false)
  const [assignees, setAssignees] = useState<ConversationAssignee[]>([])
  const [assigneesLoading, setAssigneesLoading] = useState(false)
  const [assignSaving, setAssignSaving] = useState(false)
  const [leadStatusBusy, setLeadStatusBusy] = useState(false)
  const lastMessageIdRef = useRef(0)
  const lastAuditIdRef = useRef<bigint>(BigInt(0))
  const listRequestIdRef = useRef(0)
  const detailRequestIdRef = useRef(0)
  const listInFlightRef = useRef(false)
  const reopeningActionsRef = useRef(false)
  const listAbortRef = useRef<AbortController | null>(null)
  const quotaRequestIdRef = useRef(0)
  const scrollerRef = useRef<InboxMessageScrollerHandle | null>(null)
  const composerRef = useRef<InboxComposeBarHandle>(null)
  const sendingReplyRef = useRef(false)
  const detailAbortRef = useRef<AbortController | null>(null)
  const pageAbortRef = useRef<AbortController | null>(null)
  const updatesAbortRef = useRef<AbortController | null>(null)
  const detailRef = useRef(detail)
  detailRef.current = detail
  const listRef = useRef(list)
  listRef.current = list
  const pendingUpdatesRef = useRef(false)
  const searchParamsRef = useRef(searchParams)
  searchParamsRef.current = searchParams
  const applyingSavedView = useRef(false)
  const [showSummary, setShowSummary] = useState(false)
  const [showMobileExample, setShowMobileExample] = useState(false)
  const mobileExampleTrigger = useRef<HTMLButtonElement>(null)
  const mobileExampleBack = useRef<HTMLButtonElement>(null)
  const [listScrollAtEnd, setListScrollAtEnd] = useState(false)
  const [listCanScroll, setListCanScroll] = useState(false)

  const detailCycleId = detail?.contact?.lead_cycle_id ?? null
  // Reportar pago y panel de ONE: quien gestiona leads o el asesor asignado al ciclo.
  const canWorkCycle = Boolean(user?.canManageLeads
    || (user?.id != null && detail?.contact?.lead_cycle_assigned_user_id === user.id))
  const detailSaleSlug = detail?.contact?.lead_status?.slug ?? ''
  // Desde Promesa de compra se asocia el pago; un cierre de venta sin pago vinculado también lo ofrece.
  const detailIsSaleStatus = ['promesa_de_compra', 'pago_reportado', 'venta_exitosa', 'convertido']
    .includes(detailSaleSlug)
  const canReportFromMessage = canonicalArea(user?.area ?? '') === 'educacion' && canWorkCycle
    && Boolean(detailCycleId) && PROOF_STAGES.has(detailOneCycle?.stage_slug ?? detailSaleSlug)
  const detailNeedsAssociatePayment = Boolean(
    canonicalArea(user?.area ?? '') === 'educacion' &&
      canWorkCycle &&
      detailCycleId &&
      detailIsSaleStatus &&
      !detailPaymentLinkLabel,
  )
  const detailNeedsStartAttention = Boolean(
    canonicalArea(user?.area ?? '') === 'educacion' &&
      detail?.conversation.contact_id &&
      detail.contact?.lead_cycle_open !== true &&
      !detailNeedsAssociatePayment,
  )

  useEffect(() => {
    if (
      canonicalArea(user?.area ?? '') !== 'educacion' ||
      !canWorkCycle ||
      !detailCycleId
    ) {
      setDetailPaymentLinkLabel(null)
      return
    }
    let cancelled = false
    void apiClient
      .get<{
        payment_link: { status: string; code: string | null } | null
      }>(`/api/leads/payments/link?waCycleId=${detailCycleId}`)
      .then((res) => {
        if (cancelled) return
        const link = res.ok ? res.data?.payment_link : null
        if (!link) {
          setDetailPaymentLinkLabel(null)
          return
        }
        const statusLabel =
          link.status === 'pagado'
            ? 'Pagado'
            : link.status === 'parcial'
              ? 'Parcial'
              : link.status === 'revertido'
                ? 'Revertido'
                : 'Asociado'
        setDetailPaymentLinkLabel(
          link.code ? `Pago ${statusLabel} · ${link.code}` : `Pago ${statusLabel}`,
        )
      })
    return () => {
      cancelled = true
    }
  }, [user?.area, canWorkCycle, detailCycleId])

  // Panel de solo lectura: el ciclo según MALI ONE. Si ONE no responde, el chat sigue sin el bloque.
  useEffect(() => {
    setDetailOneCycle(null)
    if (canonicalArea(user?.area ?? '') !== 'educacion' || !canWorkCycle || !detailCycleId) return
    let cancelled = false
    const refreshOne = () => void apiClient
      .get<{ cycle: OneCycleSummary | null }>(`/api/leads/one/cycle?waCycleId=${detailCycleId}`)
      .then((res) => {
        if (!cancelled && res.ok) setDetailOneCycle(res.data?.cycle ?? null)
      })
    refreshOne()
    window.addEventListener('focus', refreshOne)
    return () => {
      window.removeEventListener('focus', refreshOne)
      cancelled = true
    }
  }, [user?.area, canWorkCycle, detailCycleId, detail?.conversation.assigned_user_id])

  const selectedId = idParam ? Number(idParam) : null
  const mobileExampleOpen = selectedId == null && showMobileExample
  const startGuide = useInboxGuide(selectedId)
  const draftKey = user && selectedId && selectedId > 0
    ? `${user.id}:${user.loginLogId ?? 'session'}:${user.area}:${selectedId}`
    : null
  const activeDraftKey = useRef(draftKey)
  activeDraftKey.current = draftKey
  const draftEdit = draftKey ? replyDrafts.current.get(draftKey) : undefined
  const submittingDraft = sendingDraft ?? scheduledDraft
  const replyText = draftKey && !(submittingDraft?.key === draftKey && submittingDraft.edit === draftEdit)
    ? draftEdit?.text ?? readInboxDraft(draftKey)
    : ''
  const currentExtras = draftKey ? replyExtras[draftKey] : undefined
  const replyFile = currentExtras?.file ?? null
  const replyToMessage = currentExtras?.quote ?? null

  function updateReplyExtras(
    update: (current: { file: InboxReplyAttachment | null; quote: ReplyToMessage | null }) =>
      { file: InboxReplyAttachment | null; quote: ReplyToMessage | null },
  ) {
    if (!draftKey) return
    setReplyExtras((drafts) => {
      const current = drafts[draftKey] ?? { file: null, quote: null }
      const next = update(current)
      if (next.file || next.quote) return { ...drafts, [draftKey]: next }
      if (!drafts[draftKey]) return drafts
      const updated = { ...drafts }
      delete updated[draftKey]
      return updated
    })
  }

  function setReplyFile(file: InboxReplyAttachment | null) {
    updateReplyExtras((current) => ({ ...current, file }))
  }

  function setReplyToMessage(quote: ReplyToMessage | null) {
    updateReplyExtras((current) => ({ ...current, quote }))
  }

  function setReplyDraft(text: string) {
    if (!draftKey) return
    replyDrafts.current.set(draftKey, { text })
    writeInboxDraft(draftKey, text)
    refreshReplyDraft((current) => current + 1)
  }

  const openReading = useContext(ChatReadingContext)
  const [showInfo, setShowInfo] = useState(false)
  const savedViewsKey = user ? `mali.inbox.saved-views:${user.id}:${user.area}` : null
  const { views: savedViews, saveViews } = useInboxSavedViews(savedViewsKey)
  const filterQuerySuffix = useMemo(() => {
    const sp = new URLSearchParams(searchParams)
    sp.delete('msg')
    return inboxApiQuery(sp)
  }, [searchParams])
  const searchQuery = (searchParams.get('q') ?? '').trim()
  const highlightMsgId = Number(searchParams.get('msg') || '') || null
  const chatFilter = normalizeInboxChatParam(searchParams.get('chat'))
  const windowMaxFilter = parseWindowMaxFilter(searchParams.get('window_max'))
  const lineFilter = parseInboxLineParam(searchParams.get('line'))
  const explicitFrom = isYmdDateParam(searchParams.get('from'))
    ? searchParams.get('from')!.trim()
    : ''
  const explicitTo = isYmdDateParam(searchParams.get('to'))
    ? searchParams.get('to')!.trim()
    : ''
  const dateRange: InboxDateRange =
    explicitFrom || explicitTo || inboxDateRangeParam(searchParams) === 'custom'
      ? 'custom'
      : inboxDateRangeParam(searchParams)
  const selectedSegments = inboxSegmentTokens(searchParams.getAll('segment'))
  const excludedSegments = inboxSegmentTokens(searchParams.getAll('exclude_segment'))
  const idFilters = {
    assignee: inboxSegmentTokens(searchParams.getAll('assignee')),
    exclude_assignee: inboxSegmentTokens(searchParams.getAll('exclude_assignee')),
    status: inboxSegmentTokens(searchParams.getAll('status')),
    exclude_status: inboxSegmentTokens(searchParams.getAll('exclude_status')),
  }
  const idFilterCount = INBOX_ID_FILTER_KEYS.reduce((sum, key) => sum + idFilters[key].length, 0)
  const page = Math.max(1, Number(searchParams.get('page') ?? '1') || 1)
  const activeFilterKey = useMemo(
    () => inboxFilterKeyFromParams(searchParams),
    [searchParams],
  )

  useEffect(() => {
    if (!user || canonicalArea(user.area) !== 'educacion') return
    const apply = () => {
      if (applyingSavedView.current) return
      const stored = readCategorySelection(user.id, user.area)
      const current = [...searchParamsRef.current.getAll('category')].sort().join('\0')
      const wanted = stored ? [...stored].sort().join('\0') : ''
      if (current === wanted) return
      const next = new URLSearchParams(searchParamsRef.current)
      next.delete('category')
      next.delete('segment')
      next.delete('exclude_segment')
      next.delete('page')
      if (stored) stored.forEach((slug) => next.append('category', slug))
      setSearchParams(next, { replace: true })
    }
    apply()
    return onCategorySelection(apply)
  }, [user, setSearchParams])

  const loadList = useCallback((opts?: { silent?: boolean; skipIfInFlight?: boolean }) => {
    if (opts?.skipIfInFlight && listInFlightRef.current) return Promise.resolve()
    listAbortRef.current?.abort()
    const controller = new AbortController()
    listAbortRef.current = controller
    const requestId = ++listRequestIdRef.current
    listInFlightRef.current = true
    return apiClient
      .get<InboxListResult>(`/api/conversations${filterQuerySuffix}`, { signal: controller.signal })
      .then((result) => {
        if (requestId !== listRequestIdRef.current) return
        if (!result.ok) {
          if (!opts?.silent) {
            notify.error(result.error)
            setError(result.error)
          }
          return
        }
        setList(result.data)
        if (!opts?.silent) writeInboxListCache(cacheKey, result.data)
        if (!opts?.silent) {
          reportTtfcFirstConversations({ path: window.location.pathname })
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && !opts?.silent) setError('No se pudo cargar la bandeja. Intenta de nuevo.')
      })
      .finally(() => {
        if (requestId === listRequestIdRef.current) {
          listInFlightRef.current = false
        }
      })
  }, [filterQuerySuffix, cacheKey])

  const serviceReplyCategoryKey = searchParams.getAll('category').slice().sort().join('\0')

  const loadServiceReplies = useCallback(async () => {
    const requestId = ++quotaRequestIdRef.current
    const qs = new URLSearchParams()
    if (serviceReplyCategoryKey) {
      serviceReplyCategoryKey.split('\0').forEach((slug) => qs.append('category', slug))
    }
    const suffix = qs.toString()
    try {
      const result = await apiClient.get<ServiceReplyQuota>(
        `/api/conversations/service-replies${suffix ? `?${suffix}` : ''}`,
      )
      if (requestId !== quotaRequestIdRef.current) return
      if (result.ok) setServiceReplies(result.data)
    } catch {
      // Se vuelve a consultar al enviar o en el próximo ciclo.
    }
  }, [serviceReplyCategoryKey])

  useEffect(() => {
    setServiceReplies(null)
    void loadServiceReplies()
  }, [loadServiceReplies, user?.area])

  useEffect(() => {
    let cancelled = false
    void apiClient
      .get<InboxLineOption[]>(
        withCategoryQuery('/api/conversations/open-lines', categoryScope.query),
      )
      .then((result) => {
        if (cancelled) return
        if (!result.ok) {
          setInboxLines([])
          return
        }
        setInboxLines(result.data)
      })
      .catch(() => {
        if (!cancelled) setInboxLines([])
      })
    return () => {
      cancelled = true
    }
  }, [categoryScope.query, user?.area])

  useEffect(() => {
    let cancelled = false
    void apiClient
      .get<InboxLineOption[]>('/api/conversations/open-lines')
      .then((result) => {
        if (cancelled) return
        if (!result.ok) {
          setAuthorizedOpenLines([])
          return
        }
        setAuthorizedOpenLines(result.data)
      })
      .catch(() => {
        if (!cancelled) setAuthorizedOpenLines([])
      })
    return () => {
      cancelled = true
    }
  }, [user?.area])

  useEffect(() => {
    if (lineFilter == null) return
    if (!inboxLines.length) return
    if (inboxLines.some((line) => line.id === lineFilter)) return
    const next = new URLSearchParams(searchParamsRef.current)
    next.delete('line')
    next.delete('page')
    setSearchParams(next, { replace: true })
  }, [inboxLines, lineFilter, setSearchParams])

  useEffect(() => {
    setSelectedContactIds(new Set())
  }, [filterQuerySuffix])

  useEffect(() => {
    if (!user?.area || !bulkActionsOpen) return
    apiClient
      .get<{ attribute_definitions: AttributeFieldDefinition[] }>(
        '/api/contacts/filter-options',
      )
      .then((res) => {
        if (!res.ok) return
        const bySlug = new Map<string, AttributeFieldDefinition>()
        for (const def of res.data.attribute_definitions ?? []) {
          if (BULK_NATIVE_ATTR_SLUGS.has(def.slug)) continue
          const prev = bySlug.get(def.slug)
          if (!prev || !def.segment_slug) bySlug.set(def.slug, def)
        }
        setBulkAttrDefs(
          [...bySlug.values()].sort((a, b) => a.label.localeCompare(b.label)),
        )
      })
  }, [user?.area, bulkActionsOpen])

  const listMatchesFilters =
    list != null && inboxFilterKeyFromResult(list.filters) === activeFilterKey

  const listCount = useMemo(() => {
    if (!list || !listMatchesFilters) return null
    const n = list.total_count ?? list.items.length
    if (list.total_exact === false) return `${n}${list.pages > list.page ? '+' : ''}`
    return n
  }, [list, listMatchesFilters])

  const listPages = useMemo(() => {
    if (!list || !listMatchesFilters) return 0
    return list.pages
  }, [list, listMatchesFilters])

  const listPage =
    list && listMatchesFilters ? list.page : page

  const listBusy = list != null && !listMatchesFilters
  const showStaleList = listBusy && (list?.items.length ?? 0) > 0

  const hasActiveListFilters =
    chatFilter !== 'all' ||
    windowMaxFilter != null ||
    lineFilter != null ||
    selectedSegments.length > 0 ||
    excludedSegments.length > 0 ||
    idFilterCount > 0 ||
    Boolean(searchQuery) ||
    dateRange !== 'default'
  const canSaveView =
    chatFilter !== 'all' ||
    windowMaxFilter != null ||
    lineFilter != null ||
    selectedSegments.length > 0 ||
    excludedSegments.length > 0 ||
    idFilterCount > 0 ||
    Boolean(searchQuery) ||
    dateRange === '7d' ||
    dateRange === '30d' ||
    dateRange === 'all' ||
    Boolean(explicitFrom) ||
    Boolean(explicitTo) ||
    searchParams.getAll('category').length > 0

  function clearListFilters() {
    const next = new URLSearchParams(searchParams)
    for (const key of ['q', 'qm', 'chat', 'window_max', 'line', 'from', 'to', 'range', 'segment', 'exclude_segment', ...INBOX_ID_FILTER_KEYS, 'page', 'msg']) next.delete(key)
    setSearchInput('')
    setSearchParams(next)
  }

  function clearRefineFilters() {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    next.delete('window_max')
    next.delete('line')
    next.delete('segment')
    next.delete('exclude_segment')
    for (const key of INBOX_ID_FILTER_KEYS) next.delete(key)
    next.delete('from')
    next.delete('to')
    next.delete('range')
    setSearchParams(next)
  }

  function commitSearchText(next: URLSearchParams) {
    const q = searchInput.trim()
    if (q === (next.get('q') ?? '').trim()) return
    next.delete('msg')
    if (q) next.set('q', q)
    else next.delete('q')
  }

  function setSearchMessages(enabled: boolean) {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    commitSearchText(next)
    if (enabled) next.set('qm', '1')
    else next.delete('qm')
    setSearchParams(next)
  }

  function setSearchAllHistory(enabled: boolean) {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    next.delete('from')
    next.delete('to')
    commitSearchText(next)
    if (enabled) next.set('range', 'all')
    else next.delete('range')
    setSearchParams(next)
  }

  function currentSavedViewQuery() {
    const params = new URLSearchParams(searchParams)
    const q = searchInput.trim()
    params.delete('page')
    if (q) params.set('q', q)
    else params.delete('q')
    return inboxApiQuery(params)
  }

  function applySavedView(query: string) {
    const next = new URLSearchParams(inboxApiQuery(new URLSearchParams(query)))
    next.delete('page')
    if (user && canonicalArea(user.area) === 'educacion') {
      const requested = next.getAll('category')
      const allowed = new Set(categoryScope.options.map((option) => option.slug))
      const categories = allowed.size ? requested.filter((slug) => allowed.has(slug)) : requested
      next.delete('category')
      for (const slug of categories) next.append('category', slug)
      const stored = readCategorySelection(user.id, user.area) ?? []
      if ([...categories].sort().join('\0') !== [...stored].sort().join('\0')) {
        applyingSavedView.current = true
        try {
          writeCategorySelection(user.id, user.area, categories.length ? categories : null)
        } catch {
          notify.error('No se pudo aplicar la categoría de esta vista.')
          return
        } finally {
          applyingSavedView.current = false
        }
      }
    }
    setSearchInput(next.get('q') ?? '')
    setSearchParams(next)
  }

  const rememberDetail = useCallback((data: InboxDetail) => {
    const cache = detailCacheRef.current
    cache.delete(data.conversation.id)
    cache.set(data.conversation.id, data)
    while (cache.size > DETAIL_CACHE_MAX) {
      const oldest = cache.keys().next().value
      if (oldest == null) break
      cache.delete(oldest)
    }
  }, [])

  const loadDetail = useCallback(
    (conversationId: number, messageId?: number | null, opts?: { silent?: boolean }) => {
      detailAbortRef.current?.abort()
      pageAbortRef.current?.abort()
      pageAbortRef.current = null
      updatesAbortRef.current?.abort()
      const controller = new AbortController()
      detailAbortRef.current = controller
      const requestId = ++detailRequestIdRef.current
      if (!opts?.silent) setLoadingDetail(true)
      setLoadingMessagePage(false)
      setError('')
      return apiClient
        .get<InboxDetail>(
          `/api/conversations/${conversationId}${messageId ? `?message_id=${messageId}` : ''}`,
          { signal: controller.signal },
        )
        .then((result) => {
          if (requestId !== detailRequestIdRef.current) return
          setLoadingDetail(false)
          if (!result.ok) {
            notify.error(result.error)
            setError(result.error)
            setDetail(null)
            setContactAttributes(null)
            return
          }
          setDetail(result.data)
          rememberDetail(result.data)
          if (!messageId)
            requestAnimationFrame(() => {
              if (requestId === detailRequestIdRef.current)
                scrollerRef.current?.scrollToBottom('auto')
            })
          const cid = result.data.conversation.contact_id
          if (cid) {
            const category =
              result.data.conversation.line_program?.trim() || 'general'
            const qs = new URLSearchParams({ category, include_general: 'true' })
            apiClient
              .get<{ attributes: Record<string, string> }>(
                `/api/contacts/${cid}?${qs}`,
                { signal: controller.signal },
              )
              .then((cr) => {
                if (requestId !== detailRequestIdRef.current) return
                setContactAttributes(cr.ok
                  ? { conversationId, values: cr.data.attributes || {} }
                  : null)
              })
              .catch(() => {})
          } else {
            setContactAttributes(null)
          }
          setList((prev) => {
            if (!prev) return prev
            const item = prev.items.find((row) => row.id === conversationId)
            if (!item?.inbox_unread) return prev
            return {
              ...prev,
              unread_count: Math.max(0, (prev.unread_count ?? 0) - 1),
              items: prev.items.map((row) =>
                row.id === conversationId
                  ? { ...row, inbox_unread: false }
                  : row,
              ),
            }
          })
        })
        .catch(() => {
          if (
            !controller.signal.aborted &&
            requestId === detailRequestIdRef.current
          ) {
            setError('No se pudo cargar la conversación. Intenta de nuevo.')
            setLoadingDetail(false)
          }
        })
        .finally(() => {
          if (detailAbortRef.current === controller)
            detailAbortRef.current = null
        })
    },
    [rememberDetail],
  )

  const loadMessagePage = useCallback(async (direction: 'before' | 'after') => {
    const current = detailRef.current
    if (!current || pageAbortRef.current || detailAbortRef.current) return
    if (
      direction === 'before'
        ? !current.has_older_messages
        : !current.has_newer_messages
    )
      return
    const cursor =
      direction === 'before'
        ? current.messages[0]?.id
        : current.messages.at(-1)?.id
    if (!cursor) return
    const conversationId = current.conversation.id
    const requestId = detailRequestIdRef.current
    const controller = new AbortController()
    pageAbortRef.current = controller
    setLoadingMessagePage(true)
    try {
      const result = await apiClient.get<InboxOlderMessagesResult>(
        `/api/conversations/${conversationId}/messages?${direction}_id=${cursor}`,
        { signal: controller.signal },
      )
      if (controller.signal.aborted || requestId !== detailRequestIdRef.current)
        return
      if (!result.ok) {
        notify.error(result.error)
        return
      }
      if (direction === 'before') scrollerRef.current?.preserveScrollOnPrepend()
      setDetail((prev) => {
        if (!prev || prev.conversation.id !== conversationId) return prev
        const known = new Set(prev.messages.map((m) => m.id))
        const incoming = result.data.messages.filter((m) => !known.has(m.id))
        return {
          ...prev,
          messages: sortInboxMessages([...prev.messages, ...incoming]),
          events: mergeTimelineEvents(prev.events, result.data.events ?? []),
          ...(direction === 'before'
            ? { has_older_messages: result.data.has_older_messages }
            : { has_newer_messages: result.data.has_newer_messages }),
        }
      })
    } catch {
      if (!controller.signal.aborted)
        notify.error('No se pudieron cargar los mensajes. Intenta de nuevo.')
    } finally {
      if (pageAbortRef.current === controller) {
        pageAbortRef.current = null
        setLoadingMessagePage(false)
      }
    }
  }, [])

  const conversationPath = useCallback(
    (conversationId: number, item?: InboxListItem): string => {
      return `/conversations/${conversationId}${inboxApiQuery(searchParamsRef.current, {
        msg: item?.matched_message_id ?? undefined,
      })}`
    },
    [],
  )

  const openConversationFromNotify = useCallback(
    (conversationId: number) => {
      navigate(conversationPath(conversationId))
    },
    [navigate, conversationPath],
  )

  const {
    permission: browserNotifyPermission,
    active: browserNotifyActive,
    enable: enableBrowserNotify,
    disable: disableBrowserNotify,
    supported: browserNotifySupported,
  } = useAssignedInboxBrowserNotify({
    userId: user?.id,
    selectedConversationId: selectedId != null && selectedId > 0 ? selectedId : null,
    onOpenConversation: openConversationFromNotify,
  })

  const pollConversationUpdates = useCallback(
    async (conversationId: number) => {
      const current = detailRef.current
      if (
        !current ||
        current.conversation.id !== conversationId ||
        current.has_newer_messages ||
        detailAbortRef.current ||
        pageAbortRef.current ||
        updatesAbortRef.current
      )
        return
      const controller = new AbortController()
      updatesAbortRef.current = controller
      const requestId = detailRequestIdRef.current
      try {
        const afterId = lastMessageIdRef.current
        const afterAuditId = lastAuditIdRef.current
        const result = await apiClient.get<InboxConversationUpdates>(
          `/api/conversations/${conversationId}/updates?after_message_id=${afterId}&after_audit_id=${afterAuditId.toString()}&visible_from_id=${current.messages[0]?.id ?? 0}`,
          { signal: controller.signal },
        )
        if (
          !result.ok ||
          controller.signal.aborted ||
          requestId !== detailRequestIdRef.current
        )
          return

        const shouldScroll = scrollerRef.current?.isNearBottom() ?? true
        const incoming = result.data.messages
        const reactionPatches = result.data.message_reactions ?? []
        const deliveryPatches = result.data.message_deliveries ?? []
        const incomingEvents = result.data.events ?? []

        setDetail((prev) => {
          if (!prev || prev.conversation.id !== conversationId) return prev
          const known = new Set(prev.messages.map((message) => message.id))
          const merged = [...prev.messages]
          for (const message of incoming) {
            if (!known.has(message.id)) merged.push(message)
          }
          const ordered = sortInboxMessages(merged)
          return {
            ...prev,
            has_newer_messages: result.data.has_newer_messages,
            messages: mergeMessageDeliveries(
              mergeMessageReactions(ordered, reactionPatches),
              deliveryPatches,
            ),
            events: mergeTimelineEvents(prev.events ?? [], incomingEvents),
            conversation: {
              ...prev.conversation,
              status: result.data.conversation.status,
              last_message_at: result.data.conversation.last_message_at,
              last_user_message_at:
                result.data.conversation.last_user_message_at,
              inbox_unread: result.data.conversation.inbox_unread,
              archived: result.data.conversation.archived,
              assigned_user_id: result.data.conversation.assigned_user_id,
              assigned_user_label: result.data.conversation.assigned_user_label,
              automation_touched_at:
                result.data.conversation.automation_touched_at,
            },
            can_reply: result.data.can_reply,
            reply_blocked_reason: result.data.reply_blocked_reason,
            user_service_window_open: result.data.user_service_window_open,
            user_service_window_ends_at: result.data.user_service_window_ends_at,
            contact:
              prev.contact && result.data.lead !== undefined
                ? {
                    ...prev.contact,
                    lead_cycle_id: result.data.lead?.lead_cycle_id ?? null,
                    lead_cycle_open: result.data.lead?.lead_cycle_open ?? false,
                    lead_score: result.data.lead?.lead_score ?? null,
                    lead_status: result.data.lead?.lead_status ?? null,
                  }
                : prev.contact,
          }
        })

        if (incoming.length > 0) {
          lastMessageIdRef.current = Math.max(
            afterId,
            ...incoming.map((message) => message.id),
          )
          if (shouldScroll) {
            requestAnimationFrame(() =>
              scrollerRef.current?.scrollToBottom('auto'),
            )
          }
        } else if (
          (reactionPatches.length > 0 || incomingEvents.length > 0) &&
          shouldScroll
        ) {
          requestAnimationFrame(() =>
            scrollerRef.current?.scrollToBottom('auto'),
          )
        }

        if (incomingEvents.length > 0) {
          const nextAudit = maxAuditId(incomingEvents)
          if (nextAudit > lastAuditIdRef.current) {
            lastAuditIdRef.current = nextAudit
          }
        }
      } catch {
        // Reintentar en el próximo ciclo, sin superponer solicitudes.
      } finally {
        if (updatesAbortRef.current === controller)
          updatesAbortRef.current = null
      }
    },
    [],
  )

  useEffect(() => {
    if (!detail?.messages.length) {
      lastMessageIdRef.current = 0
    } else {
      const realIds = detail.messages.map((message) => message.id).filter((id) => id > 0)
      lastMessageIdRef.current = realIds.length ? Math.max(...realIds) : 0
    }
    lastAuditIdRef.current = maxAuditId(detail?.events ?? [])
  }, [detail?.conversation.id, detail?.messages, detail?.events])

  const requestConversationUpdates = useCallback(
    (conversationId: number) => {
      if (sendingReplyRef.current || updatesAbortRef.current) {
        pendingUpdatesRef.current = true
        return
      }
      pendingUpdatesRef.current = false
      void pollConversationUpdates(conversationId).finally(() => {
        if (!pendingUpdatesRef.current || sendingReplyRef.current) return
        if (detailRef.current?.conversation.id === conversationId) {
          requestConversationUpdates(conversationId)
        }
      })
    },
    [pollConversationUpdates],
  )

  useEffect(() => {
    sendingReplyRef.current = sendingReply
    if (!sendingReply && pendingUpdatesRef.current && selectedId != null && selectedId > 0) {
      requestConversationUpdates(selectedId)
    }
  }, [sendingReply, selectedId, requestConversationUpdates])

  const userId = user?.id
  useEffect(() => {
    if (userId == null) return
    let reloadTimer: number | null = null
    let wasConnected = isInboxRealtimeConnected()
    function scheduleListReload() {
      if (reloadTimer != null) return
      reloadTimer = window.setTimeout(() => {
        reloadTimer = null
        void loadList({ silent: true })
      }, LIST_PUSH_RELOAD_MS)
    }
    const offPush = onInboxPush<InboxListItem>((push) => {
      const current = listRef.current
      const row = push.conversation
      if (current && row) {
        const matches = pushRowMatchesView(row, current.filters, userId)
        if (matches === null) {
          setList((prev) =>
            prev
              ? {
                  ...prev,
                  items: prev.items.map((item) =>
                    item.id === row.id
                      ? { ...row, matched_message_id: item.matched_message_id }
                      : item,
                  ),
                }
              : prev,
          )
          scheduleListReload()
        } else {
          setList((prev) =>
            prev ? applyInboxPushRow(prev, row, matches, push.unread_changed) : prev,
          )
        }
      }
      if (push.conversation_id === detailRef.current?.conversation.id) {
        requestConversationUpdates(push.conversation_id)
      }
    })
    const offInvalidated = onInboxInvalidated(() => {
      scheduleListReload()
      const openId = detailRef.current?.conversation.id
      if (openId) requestConversationUpdates(openId)
    })
    const offStatus = onInboxRealtimeStatus((connected) => {
      if (connected && wasConnected) {
        scheduleListReload()
        const openId = detailRef.current?.conversation.id
        if (openId) requestConversationUpdates(openId)
      }
      if (connected) wasConnected = true
    })
    return () => {
      if (reloadTimer != null) window.clearTimeout(reloadTimer)
      offPush()
      offInvalidated()
      offStatus()
    }
  }, [userId, loadList, requestConversationUpdates])

  useEffect(() => {
    let lastListPoll = Date.now()
    let lastQuotaPoll = Date.now()
    let lastDetailPoll = Date.now()
    function tick() {
      if (document.visibilityState === 'hidden') return
      const now = Date.now()
      const live = isInboxRealtimeConnected()
      if (now - lastListPoll >= (live ? INBOX_LIVE_RESYNC_MS : 15000)) {
        lastListPoll = now
        // Con socket vivo también resincroniza: si LISTEN de PG falló un rato,
        // el cliente puede seguir “conectado” y haberse perdido eventos.
        void loadList({ silent: true, skipIfInFlight: true })
      }
      if (now - lastQuotaPoll >= 60000) {
        lastQuotaPoll = now
        void loadServiceReplies()
      }
      if (
        selectedId != null &&
        selectedId > 0 &&
        !sendingReplyRef.current &&
        (!live || now - lastDetailPoll >= INBOX_LIVE_RESYNC_MS)
      ) {
        lastDetailPoll = now
        void pollConversationUpdates(selectedId)
      }
    }

    const timer = window.setInterval(() => tick(), INBOX_POLL_MS)
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') { lastListPoll = 0; tick() }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [loadList, loadServiceReplies, pollConversationUpdates, selectedId])

  useEffect(() => {
    setList((prev) => prev ?? readInboxListCache(cacheKey))
    setError('')
    void loadList()
    return () => listAbortRef.current?.abort()
  }, [loadList, cacheKey])

  useEffect(() => {
    if (selectedId == null || Number.isNaN(selectedId)) {
      detailRequestIdRef.current += 1
      setDetail(null)
      setContactAttributes(null)
      setLoadingDetail(false)
      setError('')
      return
    }

    const cached = highlightMsgId ? undefined : detailCacheRef.current.get(selectedId)
    if (cached) {
      setDetail(cached)
      setLoadingDetail(false)
    } else {
      setDetail(null)
      setLoadingDetail(true)
    }
    setContactAttributes(null)
    setError('')

    if (selectedId < 0) {
      const contactId = -selectedId
      const requestId = ++detailRequestIdRef.current
      void openContactChatRef.current(contactId, {
        navigateTo: (id) => {
          if (requestId !== detailRequestIdRef.current) return
          navigate(conversationPath(id), { replace: true })
        },
        onCancel: () => {
          if (requestId !== detailRequestIdRef.current) return
          setLoadingDetail(false)
          navigate('/conversations', { replace: true })
        },
      }).then((result) => {
        if (requestId !== detailRequestIdRef.current) return
        if (result === 'picking') {
          setLoadingDetail(false)
          return
        }
        if (result === 'failed') {
          setLoadingDetail(false)
          setError('No se pudo abrir el chat')
        }
      })
      return
    }

    void loadDetail(selectedId, highlightMsgId, cached ? { silent: true } : undefined)
  }, [selectedId, highlightMsgId, navigate, loadDetail, conversationPath])

  useEffect(() => () => {
    detailRequestIdRef.current += 1
    detailAbortRef.current?.abort()
    pageAbortRef.current?.abort()
    pageAbortRef.current = null
    updatesAbortRef.current?.abort()
  }, [selectedId, highlightMsgId])

  const resolvedHighlightMsgId = useMemo(() => {
    if (highlightMsgId) return highlightMsgId
    if (!searchQuery || !detail?.messages.length) return null
    const q = searchQuery.toLowerCase()
    const match = detail.messages.find((message) =>
      message.body_text?.toLowerCase().includes(q),
    )
    return match?.id ?? null
  }, [highlightMsgId, searchQuery, detail?.messages])

  const messageById = useMemo(
    () => new Map((detail?.messages ?? []).map((message) => [message.id, message])),
    [detail?.messages],
  )

  const timelineItems = useMemo(
    () => buildChatTimeline(detail?.messages ?? [], detail?.events ?? []),
    [detail?.messages, detail?.events],
  )

  const detailHeading = detail
    ? (() => {
        const crmName = formatContactName(
          detail.contact?.name,
          detail.contact?.last_name,
        )
        return chatDisplayName({
          phone: detail.conversation.phone,
          contactName: crmName,
          profileName: detail.conversation.wa_profile_name,
          username: detail.conversation.wa_username,
        })
      })()
    : ''

  function openChatActions(ctx: ChatActionsContext) {
    setActionsContext(ctx)
    setActionsOpen(true)
  }

  /** Abre overlays tras cerrar el ContextMenu (evita body pointer-events:none bloqueado). */
  function openAfterContextMenu(action: () => void) {
    window.setTimeout(action, 0)
  }

  function openAssignSheet(source: AssignContext) {
    setAssignContext(source)
  }

  function openAssignFromActions(ctx: ChatActionsContext) {
    if (!ctx.conversationId || ctx.conversationId <= 0) return
    setActionsOpen(false)
    openAssignSheet({
      conversationId: ctx.conversationId,
      heading: ctx.heading,
      phone: ctx.phone,
      assignedUserId: ctx.assignedUserId,
      returnToActions: true,
    })
  }

  function openLeadStatusSheet(source: LeadStatusContext) {
    setLeadStatusContext(source)
  }

  function openLeadStatusFromActions(ctx: ChatActionsContext) {
    if (!ctx.contactId) return
    setActionsOpen(false)
    openLeadStatusSheet({
      contactId: ctx.contactId,
      conversationId: ctx.conversationId,
      heading: ctx.heading,
      phone: ctx.phone,
      leadStatusId: ctx.leadStatusId,
      leadStatusLabel: ctx.leadStatusLabel,
      category: detail?.conversation.line_program || 'general',
      returnToActions: true,
    })
  }

  async function openAssociatePaymentFromActions(ctx: ChatActionsContext) {
    if (!ctx.contactId) return
    // Preferir ciclo del detail (incluye cerrado tras venta exitosa).
    const fromDetail =
      detail?.conversation.contact_id === ctx.contactId
        ? detail.contact
        : null
    if (fromDetail?.lead_cycle_id) {
      setActionsOpen(false)
      setPaymentContext({
        cycleId: fromDetail.lead_cycle_id,
        contactId: ctx.contactId,
        contactLabel: ctx.heading,
      })
      setPaymentOpen(true)
      return
    }
    if (!ctx.leadStatusId && !ctx.leadStatusLabel) {
      notify.error('Sin ciclo iniciado. Inicia el ciclo antes de asociar un pago.')
      return
    }
    setPaymentBusy(true)
    const qs = new URLSearchParams({ contact_id: String(ctx.contactId) })
    if (ctx.conversationId && ctx.conversationId > 0) {
      qs.set('conversation_id', String(ctx.conversationId))
    }
    const attention = await apiClient.get<{
      id: number
      closed_at: string | null
    } | null>(`/api/leads/attention/current?${qs}`)
    setPaymentBusy(false)
    if (!attention.ok || !attention.data?.id) {
      notify.error(
        attention.ok
          ? 'Sin ciclo iniciado. Inicia el ciclo antes de asociar un pago.'
          : attention.error,
      )
      return
    }
    setActionsOpen(false)
    setPaymentContext({
      cycleId: attention.data.id,
      contactId: ctx.contactId,
      contactLabel: ctx.heading,
    })
    setPaymentOpen(true)
  }

  function backToChatActions() {
    reopeningActionsRef.current = true
    setAssignContext(null)
    setLeadStatusContext(null)
    setActionsOpen(true)
  }

  function openContactSheet(opts: {
    mode: 'edit' | 'create'
    contactId?: number | null
    phone: string
    whatsappUserId?: string | null
    prefillName?: string
    saleMissingFields?: string[]
  }) {
    setContactSheetMode(opts.mode)
    setContactSheetContactId(opts.contactId ?? null)
    setContactSheetPhone(opts.phone)
    setContactSheetUserId(opts.whatsappUserId ?? null)
    setContactSheetPrefillName(
      opts.mode === 'create' ? String(opts.prefillName ?? '').trim() : '',
    )
    setContactSheetSaleMissing(opts.saleMissingFields ?? [])
    if (!opts.saleMissingFields?.length) setPendingSaleStatus(null)
    setContactSheetOpen(true)
  }

  const actionsConversationId = actionsContext?.conversationId ?? null

  const urlQ = searchParams.get('q') ?? ''
  useEffect(() => {
    setSearchInput(urlQ)
  }, [urlQ])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const q = searchInput.trim()
      const next = new URLSearchParams(searchParams)
      next.delete('msg')
      const currentQ = (next.get('q') ?? '').trim()
      if (q === currentQ) return
      next.delete('page')
      if (q) next.set('q', q)
      else next.delete('q')
      setSearchParams(next)
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [searchInput, searchParams, setSearchParams])

  function setChatFilter(chat: InboxListResult['filters']['chat']) {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    if (chat === 'all') next.delete('chat')
    else next.set('chat', chat)
    if (isArchivedChatFilter(chat)) next.delete('window_max')
    setSearchParams(next)
  }

  function setWindowMaxFilter(windowMax: WindowMaxFilter) {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    if (windowMax == null) next.delete('window_max')
    else next.set('window_max', String(windowMax))
    setSearchParams(next)
  }

  function setLineFilter(lineId: number | null) {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    if (lineId == null) next.delete('line')
    else next.set('line', String(lineId))
    setSearchParams(next)
  }

  function setDateRangeFilter(range: InboxDateRange, from = '', to = '') {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    next.delete('from')
    next.delete('to')
    next.delete('range')
    if (range === 'custom') {
      if (isYmdDateParam(from)) next.set('from', from.trim())
      if (isYmdDateParam(to)) next.set('to', to.trim())
      if (!next.get('from') && !next.get('to')) next.set('range', 'custom')
    } else if (range !== 'default') next.set('range', range)
    setSearchParams(next)
  }

  /** Incluir y excluir son excluyentes: marcar uno quita el mismo valor del otro. */
  function toggleSegmentParam(key: keyof typeof INBOX_PAIRED_PARAM, slug: string) {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    const otherKey = INBOX_PAIRED_PARAM[key]
    const current = inboxSegmentTokens(next.getAll(key))
    const adding = !current.includes(slug)
    next.delete(key)
    const kept = adding ? [...current, slug] : current.filter((item) => item !== slug)
    kept.forEach((item) => next.append(key, item))
    if (adding) {
      const other = inboxSegmentTokens(next.getAll(otherKey)).filter((item) => item !== slug)
      next.delete(otherKey)
      other.forEach((item) => next.append(otherKey, item))
    }
    setSearchParams(next)
  }

  function toggleSegment(slug: string) {
    toggleSegmentParam('segment', slug)
  }

  function toggleExcludedSegment(slug: string) {
    toggleSegmentParam('exclude_segment', slug)
  }

  /** Una sola actualización de la URL: dos seguidas con el mismo searchParams se pisan. */
  function clearParams(...keys: string[]) {
    const next = new URLSearchParams(searchParams)
    for (const key of keys) next.delete(key)
    next.delete('page')
    setSearchParams(next)
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault()
      const q = searchInput.trim()
      const next = new URLSearchParams(searchParams)
      next.delete('msg')
      next.delete('page')
      if (q) next.set('q', q)
      else next.delete('q')
      setSearchParams(next)
    }
  }

  function goToPage(nextPage: number) {
    const next = new URLSearchParams(searchParams)
    if (nextPage <= 1) next.delete('page')
    else next.set('page', String(nextPage))
    setSearchParams(next)
  }

  function getChatListViewport(): HTMLElement | null {
    return document.querySelector(
      '.conversations-inbox-sidebar [data-radix-scroll-area-viewport]',
    )
  }

  function scrollChatListEdge() {
    const el = getChatListViewport()
    if (!el) return
    el.scrollTo({
      top: listScrollAtEnd ? 0 : el.scrollHeight,
      behavior: 'smooth',
    })
  }

  useEffect(() => {
    const viewport = getChatListViewport()
    if (!viewport) return

    function sync() {
      const el = viewport!
      const canScroll = el.scrollHeight > el.clientHeight + 8
      setListCanScroll(canScroll)
      setListScrollAtEnd(
        canScroll && el.scrollHeight - el.scrollTop - el.clientHeight < 48,
      )
    }

    sync()
    viewport.addEventListener('scroll', sync, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null
    ro?.observe(viewport)
    const content = viewport.firstElementChild
    if (content instanceof HTMLElement) ro?.observe(content)

    return () => {
      viewport.removeEventListener('scroll', sync)
      ro?.disconnect()
    }
  }, [list?.items.length, listPage, listPages])

  async function onSelectItem(item: InboxListItem) {
    if (item.is_virtual && item.contact_id) {
      setLoadingDetail(true)
      const result = await openContactChat(item.contact_id, {
        navigateTo: (id) => navigate(conversationPath(id, item)),
        onCancel: () => setLoadingDetail(false),
      })
      if (result !== 'opened') setLoadingDetail(false)
      if (result === 'failed') setError('No se pudo abrir el chat')
      return
    }
    navigate(conversationPath(item.id, item))
  }

  async function onModeChange(
    status: 'bot' | 'human',
    conversationId?: number | null,
  ) {
    const convId = conversationId ?? actionsConversationId ?? selectedId
    if (!convId || convId <= 0) return
    const switchingToBot = status === 'bot'
    const ok = await confirm({
      title: switchingToBot ? 'Pasar a modo Bot' : 'Pasar a modo Asesor',
      description: switchingToBot
        ? 'El bot volverá a atender este chat. Las respuestas humanas quedan pausadas hasta que lo pases a Asesor.'
        : 'El bot dejará de responder en este chat para que puedas escribir libremente.',
      confirmLabel: switchingToBot ? 'Pasar a Bot' : 'Pasar a Asesor',
    })
    if (!ok) return
    const result = await apiClient.patch<{ status: 'bot' | 'human' }>(
      `/api/conversations/${convId}/mode`,
      { status },
    )
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    notify.success(switchingToBot ? 'Modo Bot activado' : 'Modo Asesor activado')
    if (selectedId === convId) void loadDetail(convId)
    void loadList()
  }

  async function onMarkUnread(conversationId?: number | null) {
    const convId = conversationId ?? actionsConversationId ?? selectedId
    if (!convId || convId <= 0) return
    const result = await apiClient.post<{ ok: true }>(
      `/api/conversations/${convId}/mark-unread`,
      {},
    )
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    notify.success('Marcado como no leído')
    if (selectedId === convId) {
      navigate(`/conversations${filterQuerySuffix}`)
    }
    void loadList()
  }

  async function onSetArchived(
    archived: boolean,
    conversationId?: number | null,
  ) {
    const convId = conversationId ?? actionsConversationId ?? selectedId
    if (!convId || convId <= 0) return
    const result = await apiClient.patch<{ archived: boolean }>(
      `/api/conversations/${convId}/archive`,
      { archived },
    )
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    notify.success(archived ? 'Chat archivado' : 'Chat desarchivado')
    if (selectedId === convId) {
      if (archived || isArchivedChatFilter(chatFilter)) {
        navigate(`/conversations${filterQuerySuffix}`)
      } else {
        void loadDetail(convId)
      }
    }
    void loadList()
  }

  async function onLeadScore(score: number | null) {
    const convId = actionsConversationId ?? selectedId
    if (!convId || convId <= 0) return
    const result = await apiClient.post<{ lead_score: number | null }>(
      `/api/conversations/${convId}/lead-score`,
      score == null
        ? { lead_score_clear: '1' }
        : { lead_score: String(score) },
    )
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    if (selectedId === convId) void loadDetail(convId)
    void loadList()
  }

  async function onStartAttention(opts?: {
    contactId?: number | null
    conversationId?: number | null
  }): Promise<boolean> {
    const contactId =
      opts?.contactId ??
      leadStatusContext?.contactId ??
      actionsContext?.contactId ??
      detail?.conversation.contact_id ??
      null
    if (!contactId) {
      notify.error('Vincula un contacto antes de iniciar el ciclo')
      return false
    }
    const conversationId =
      opts?.conversationId !== undefined
        ? opts.conversationId
        : leadStatusContext?.conversationId ??
          actionsContext?.conversationId ??
          detail?.conversation.id ??
          selectedId ??
          null
    setLeadStatusBusy(true)
    const result = await apiClient.post<{
      id: number
      lead_status_id: number | null
    }>('/api/leads/attention/start', {
      contact_id: contactId,
      conversation_id:
        conversationId && conversationId > 0 ? conversationId : undefined,
    })
    setLeadStatusBusy(false)
    if (!result.ok) {
      notify.error(result.error)
      return false
    }
    notify.success('Ciclo iniciado')
    setLeadStatusContext(null)
    if (selectedId) void loadDetail(selectedId)
    void loadList()
    return true
  }

  function openAssociatePaymentFromDetail(proofUrl?: string, proofMessageId?: number, referenceText?: string) {
    if (!detail?.conversation.contact_id || !detail.contact?.lead_cycle_id) {
      notify.error('Sin ciclo para asociar pago')
      return
    }
    setLeadStatusContext(null)
    setPaymentContext({
      cycleId: detail.contact.lead_cycle_id,
      contactId: detail.conversation.contact_id,
      contactLabel: chatDisplayName({
        phone: detail.conversation.phone,
        contactName: formatContactName(
          detail.contact.name,
          detail.contact.last_name,
        ),
        profileName: detail.conversation.wa_profile_name,
        username: detail.conversation.wa_username,
      }),
      proofUrl, proofMessageId, referenceText,
    })
    setPaymentOpen(true)
  }

  function attachProofFromImage(_message: InboxMessage, mediaUrl: string) {
    const absolute = /^https?:\/\//i.test(mediaUrl)
      ? mediaUrl
      : `${window.location.origin}${mediaUrl.startsWith('/') ? '' : '/'}${mediaUrl}`
    openAssociatePaymentFromDetail(absolute, Number(_message.id))
  }

  async function onLeadStatus(
    statusId: number,
    opts?: {
      contactId?: number
      category?: string
      conversationId?: number | null
      skipContextClear?: boolean
    },
  ): Promise<boolean> {
    const contactId =
      opts?.contactId ??
      leadStatusContext?.contactId ??
      actionsContext?.contactId ??
      detail?.conversation.contact_id ??
      null
    if (!contactId) return false
    const conversationId =
      opts?.conversationId !== undefined
        ? opts.conversationId
        : leadStatusContext?.conversationId ??
          actionsContext?.conversationId ??
          detail?.conversation.id ??
          selectedId ??
          null
    const category =
      opts?.category ||
      leadStatusContext?.category ||
      detail?.conversation.line_program ||
      'general'
    setLeadStatusBusy(true)
    const result = await apiClient.patch<{
      lead_status_id: number | null
      lead_status: { id: number; slug: string; label: string } | null
    }>(`/api/leads/contacts/${contactId}/status`, {
      status_id: statusId,
      category,
      conversation_id: conversationId && conversationId > 0 ? conversationId : undefined,
    })
    setLeadStatusBusy(false)
    if (!result.ok) {
      if (result.code === 'missing_fields') {
        const phone =
          leadStatusContext?.phone ||
          actionsContext?.phone ||
          detail?.conversation.phone ||
          ''
        const whatsappUserId =
          detail?.conversation.whatsapp_user_id ?? null
        setPendingSaleStatus({
          statusId,
          contactId,
          category,
          conversationId:
            conversationId && conversationId > 0 ? conversationId : null,
        })
        if (!opts?.skipContextClear) setLeadStatusContext(null)
        notify.error(
          result.error ||
            'Completa los datos del contacto antes de marcar venta exitosa',
        )
        openContactSheet({
          mode: 'edit',
          contactId,
          phone,
          whatsappUserId,
          saleMissingFields: result.missing_fields ?? [],
        })
        return false
      }
      notify.error(result.error)
      return false
    }
    setPendingSaleStatus(null)
    setContactSheetSaleMissing([])
    const fromActions = leadStatusContext?.returnToActions
    if (!opts?.skipContextClear) setLeadStatusContext(null)
    notify.success(
      result.data.lead_status?.label
        ? `Estado: ${result.data.lead_status.label}`
        : 'Estado actualizado',
    )
    if (fromActions) {
      setActionsContext(null)
    } else {
      setActionsContext((prev) =>
        prev
          ? {
              ...prev,
              leadStatusId: result.data.lead_status_id,
              leadStatusLabel: result.data.lead_status?.label ?? null,
            }
          : prev,
      )
    }
    if (selectedId) void loadDetail(selectedId)
    void loadList()
    return true
  }

  function onMessageCopy(message: InboxMessage) {
    const text = message.body_text?.trim()
    if (!text) return
    void navigator.clipboard.writeText(text)
  }

  function onMessageReply(message: InboxMessage) {
    setReplyToMessage({
      id: message.id,
      preview: messageReplyPreview(message),
      outbound: message.direction === 'outbound',
    })
  }

  async function onMessageReact(message: InboxMessage, emoji: string) {
    if (!selectedId || selectedId <= 0 || !detail?.can_reply) {
      notify.error('No puedes reaccionar en este momento')
      return
    }
    const result = await apiClient.post<{
      ok: true
      target_message_id: number
      reaction: InboxMessageReaction | null
    }>(`/api/conversations/${selectedId}/messages/${message.id}/react`, { emoji })
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    setDetail((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        messages: mergeMessageReactions(prev.messages, [
          { id: result.data.target_message_id, reaction: result.data.reaction },
        ]),
      }
    })
  }

  async function onRetryMessage(message: InboxMessage) {
    if (
      !detail ||
      message.delivery?.status !== 'failed' ||
      message.delivery.retryable === false
    ) {
      return
    }
    const result = await apiClient.post<InboxMessage>(
      `/api/conversations/${detail.conversation.id}/messages/${message.id}/retry`,
      {},
    )
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    setDetail((prev) => {
      if (!prev || prev.conversation.id !== detail.conversation.id) return prev
      const next = {
        ...prev,
        messages: prev.messages.map((row) =>
          row.id === message.id ? result.data : row,
        ),
      }
      rememberDetail(next)
      return next
    })
  }

  async function onSendReply(event: FormEvent) {
    event.preventDefault()
    if (!draftKey || !selectedId || detail?.conversation.id !== selectedId ||
        !detail.can_reply || sendingReplyRef.current || schedulingReplyRef.current) return
    const submittedDraft = replyDrafts.current.get(draftKey)
    const text = replyText.trim()
    const file = replyFile?.file
    const replyTo = replyToMessage
    if (!text && !file) {
      notify.error('Escribe un mensaje o adjunta un archivo')
      return
    }
    const convId = selectedId
    const echoId = -Date.now()
    const previewUrl = file ? URL.createObjectURL(file) : ''
    const echo: InboxMessage = {
      id: echoId,
      direction: 'outbound',
      body_text: replyFile?.voiceNote ? 'Nota de voz' : text || (file ? file.name : ''),
      message_type: file ? echoMessageType(file) : 'text',
      created_at: new Date().toISOString(),
      is_ai: false,
      has_downloadable_media: false,
      delivery: { status: 'pending', label: 'Enviando…' },
      reply_to: replyTo
        ? {
            message_id: replyTo.id,
            preview: replyTo.preview,
            outbound: replyTo.outbound,
          }
        : null,
      media_preview: previewUrl ? { url: previewUrl, mime: file?.type || null } : null,
    }
    const previewText = text
      ? text.length > 120
        ? `${text.slice(0, 120)}…`
        : text
      : replyFile?.voiceNote ? 'Nota de voz' : file?.name || ''

    sendingReplyRef.current = true
    setSendingDraft({ key: draftKey, edit: submittedDraft })
    updateReplyExtras(() => ({ file: null, quote: null }))
    setDetail((prev) => {
      if (!prev || prev.conversation.id !== convId) return prev
      const next = {
        ...prev,
        messages: sortInboxMessages([...prev.messages, echo]),
        conversation: {
          ...prev.conversation,
          last_message_at: echo.created_at,
        },
      }
      rememberDetail(next)
      return next
    })
    setList((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        items: prev.items.map((row) =>
          row.id === convId
            ? {
                ...row,
                preview: previewText || row.preview,
                last_message_at: echo.created_at,
                last_outbound_message_at: echo.created_at,
                inbox_unread: false,
              }
            : row,
        ),
      }
    })
    requestAnimationFrame(() => scrollerRef.current?.scrollToBottom('smooth'))

    const replyPayload = replyTo
      ? { message: text, reply_to_message_id: replyTo.id }
      : { message: text }
    const result = await (file
      ? (() => {
          const formData = new FormData()
          if (text) formData.append('message', text)
          formData.append('file', file)
          if (replyFile?.voiceNote) formData.append('voice_note', 'true')
          if (replyTo) {
            formData.append('reply_to_message_id', String(replyTo.id))
          }
          return apiClient.postFormData<{ messages: InboxMessage[] }>(
            `/api/conversations/${convId}/reply`,
            formData,
          )
        })()
      : apiClient.post<{ messages: InboxMessage[] }>(
          `/api/conversations/${convId}/reply`,
          replyPayload,
        )).catch(() => ({
          ok: false as const,
          error: 'No se pudo confirmar el envío. Revisa el chat antes de volver a enviarlo.',
        }))
    sendingReplyRef.current = false
    setSendingDraft(null)
    const dropEcho = (messages: InboxMessage[], sent: InboxMessage[] = []) => {
      const byId = new Map(
        messages
          .filter((message) => message.id !== echoId)
          .map((message) => [message.id, message]),
      )
      for (const message of sent) byId.set(message.id, message)
      return sortInboxMessages([...byId.values()])
    }
    if (!result.ok) {
      notify.error(result.error)
      updateReplyExtras((current) => ({
        file: current.file ?? replyFile,
        quote: current.quote ?? replyTo,
      }))
      setDetail((prev) => {
        if (!prev || prev.conversation.id !== convId) return prev
        const next = { ...prev, messages: dropEcho(prev.messages) }
        rememberDetail(next)
        return next
      })
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      return
    }
    if (replyDrafts.current.get(draftKey) === submittedDraft) setReplyDraft('')
    void loadServiceReplies()
    const sent = result.data.messages ?? []
    if (
      detailRef.current?.conversation.id === convId &&
      detailRef.current.has_newer_messages
    ) {
      void loadDetail(convId)
    }
    setDetail((prev) => {
      if (!prev || prev.conversation.id !== convId) return prev
      if (prev.has_newer_messages) {
        const next = { ...prev, messages: dropEcho(prev.messages) }
        rememberDetail(next)
        return next
      }
      const merged = dropEcho(prev.messages, sent)
      const last = merged[merged.length - 1]
      const next = {
        ...prev,
        messages: merged,
        conversation: {
          ...prev.conversation,
          last_message_at: last?.created_at ?? prev.conversation.last_message_at,
        },
      }
      rememberDetail(next)
      return next
    })
    if (previewUrl) requestAnimationFrame(() => URL.revokeObjectURL(previewUrl))
  }

  async function onScheduleMessage(scheduledAtIso: string): Promise<boolean> {
    if (!draftKey || !selectedId || detail?.conversation.id !== selectedId ||
        !detail.can_reply || sendingReplyRef.current || schedulingReplyRef.current) {
      return false
    }
    if (replyFile?.voiceNote) {
      notify.error('No se pueden programar notas de voz. Envíala ahora.')
      return false
    }
    const submittedDraft = replyDrafts.current.get(draftKey)
    const text = replyText.trim()
    const file = replyFile?.file
    const replyTo = replyToMessage
    if (!text && !file) {
      notify.error('Escribe un mensaje o adjunta un archivo')
      return false
    }
    const convId = selectedId
    const scheduleDraftKey = draftKey
    const echoId = -Date.now()
    const previewUrl = file ? URL.createObjectURL(file) : ''
    const echo: InboxMessage = {
      id: echoId,
      direction: 'outbound',
      body_text: text || (file ? file.name : ''),
      message_type: file ? echoMessageType(file) : 'text',
      created_at: new Date().toISOString(),
      is_ai: false,
      has_downloadable_media: false,
      delivery: { status: 'scheduled', label: 'Programado' },
      scheduled_at: scheduledAtIso,
      reply_to: replyTo
        ? {
            message_id: replyTo.id,
            preview: replyTo.preview,
            outbound: replyTo.outbound,
          }
        : null,
      media_preview: previewUrl ? { url: previewUrl, mime: file?.type || null } : null,
    }
    const whenLabel = (() => {
      const date = new Date(scheduledAtIso)
      if (Number.isNaN(date.getTime())) return null
      const day = date
        .toLocaleDateString('es-PE', {
          day: 'numeric',
          month: 'short',
          timeZone: 'America/Lima',
        })
        .replace(/\./g, '')
      const time = date
        .toLocaleTimeString('es-PE', {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'America/Lima',
        })
        .replace(/\s+/g, ' ')
        .replace(/\.\s*/g, '')
        .toLowerCase()
      return `${day} ${time}`
    })()
    const optimisticEvent: InboxTimelineEvent = {
      id: `local-sched-${echoId}`,
      created_at: echo.created_at,
      label: whenLabel
        ? `Mensaje programado para ${whenLabel}`
        : 'Mensaje programado',
      action: 'view_scheduled',
    }

    schedulingReplyRef.current = true
    setScheduledDraft({ key: scheduleDraftKey, edit: submittedDraft })
    setDetail((prev) => {
      if (!prev || prev.conversation.id !== convId) return prev
      const next = {
        ...prev,
        messages: sortInboxMessages([...prev.messages, echo]),
        events: [...prev.events, optimisticEvent],
      }
      rememberDetail(next)
      return next
    })
    requestAnimationFrame(() => scrollerRef.current?.scrollToBottom('smooth'))

    const result = await (file
      ? (() => {
          const formData = new FormData()
          if (text) formData.append('message', text)
          formData.append('file', file)
          formData.append('scheduled_at', scheduledAtIso)
          if (replyTo) {
            formData.append('reply_to_message_id', String(replyTo.id))
          }
          return apiClient.postFormData<{ messages: InboxMessage[] }>(
            `/api/conversations/${convId}/schedule`,
            formData,
          )
        })()
      : apiClient.post<{ messages: InboxMessage[] }>(
          `/api/conversations/${convId}/schedule`,
          {
            message: text,
            scheduled_at: scheduledAtIso,
            ...(replyTo ? { reply_to_message_id: replyTo.id } : {}),
          },
        )).catch(() => ({
          ok: false as const,
          error: 'No se pudo programar el mensaje.',
        }))
    schedulingReplyRef.current = false
    setScheduledDraft(null)
    if (activeDraftKey.current !== scheduleDraftKey) detailCacheRef.current.delete(convId)

    const dropEcho = (messages: InboxMessage[], sent: InboxMessage[] = []) => {
      const byId = new Map(
        messages
          .filter((message) => message.id !== echoId)
          .map((message) => [message.id, message]),
      )
      for (const message of sent) byId.set(message.id, message)
      return sortInboxMessages([...byId.values()])
    }
    const dropLocalEvent = (events: InboxTimelineEvent[]) =>
      events.filter((event) => event.id !== optimisticEvent.id)

    if (!result.ok) {
      notify.error(result.error)
      setDetail((prev) => {
        if (!prev || prev.conversation.id !== convId) return prev
        const next = {
          ...prev,
          messages: dropEcho(prev.messages),
          events: dropLocalEvent(prev.events),
        }
        rememberDetail(next)
        return next
      })
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      return false
    }
    if (replyDrafts.current.get(scheduleDraftKey) === submittedDraft) setReplyDraft('')
    updateReplyExtras((current) => ({
      file: current.file === replyFile ? null : current.file,
      quote: current.quote === replyTo ? null : current.quote,
    }))
    const sent = result.data.messages ?? []
    notify.success('Mensaje programado')
    // activeDraftKey: detailRef puede seguir en el chat anterior durante la transición.
    if (activeDraftKey.current === scheduleDraftKey) {
      void loadDetail(convId)
    }
    setDetail((prev) => {
      if (!prev || prev.conversation.id !== convId) return prev
      const next = {
        ...prev,
        messages: dropEcho(prev.messages, sent),
        events: dropLocalEvent(prev.events),
      }
      rememberDetail(next)
      return next
    })
    if (previewUrl) requestAnimationFrame(() => URL.revokeObjectURL(previewUrl))
    return true
  }

  const canAssign =
    detail?.can_assign_conversations ?? list?.can_assign_conversations ?? false

  // Opciones de los filtros de asesor y estado (0 = sin asignar / sin estado).
  const [filterAssignees, setFilterAssignees] = useState<ConversationAssignee[]>([])
  const [filterStatuses, setFilterStatuses] = useState<LeadStatusOption[]>([])
  useEffect(() => {
    if (!canAssign) return
    void apiClient.get<{ assignees: ConversationAssignee[] }>('/api/conversations/assignees')
      .then((result) => { if (result.ok) setFilterAssignees(result.data.assignees) })
  }, [canAssign])
  useEffect(() => {
    void apiClient.get<LeadStatusOption[]>('/api/leads/statuses')
      .then((result) => { if (result.ok) setFilterStatuses(result.data) })
  }, [])
  const assigneeOptions = useMemo(() => [
    { slug: '0', label: 'Sin asignar', color_key: 'slate' },
    ...filterAssignees.map((item) => ({ slug: String(item.id), label: item.label, color_key: 'slate' })),
  ], [filterAssignees])
  const statusOptions = useMemo(() => [
    { slug: '0', label: 'Sin estado', color_key: 'slate' },
    ...filterStatuses.map((item) => ({ slug: String(item.id), label: item.label, color_key: 'slate' })),
  ], [filterStatuses])
  const idFilterLabel = (key: 'assignee' | 'status', id: string) =>
    (key === 'assignee' ? assigneeOptions : statusOptions).find((item) => item.slug === id)?.label
      ?? (key === 'assignee' ? 'Asesor ' : 'Estado ') + id

  const canSwitchLine =
    Boolean(detail?.conversation.contact_id) &&
    userHasPermission(user, PERMISSION.CONVERSATIONS_MANAGE) &&
    authorizedOpenLines.length > 1

  async function onSwitchLine() {
    if (!detail || !canSwitchLine || openChatBusy) return
    const contactId = detail.conversation.contact_id
    if (!contactId) return
    const currentId = detail.conversation.id
    const result = await openContactChat(contactId, {
      categoryQuery: '',
      currentLineId: detail.conversation.whatsapp_line_id ?? null,
      title: 'Abrir en otra línea',
      description: 'Elige la línea de atención a la que quieres ir.',
      navigateTo: (id) => {
        if (id === currentId) return
        navigate(conversationPath(id))
      },
    })
    if (result === 'same') {
      notify.info('Ya estás en esta línea')
    }
  }

  const canOpenListContact = (contactId: number | null | undefined, _phone: string | null) =>
    contactId ? userCanUpdateContacts(user) : userCanCreateContacts(user)

  useEffect(() => {
    if ((!assigneePickerOpen && !assignContext && !bulkActionsOpen) || !canAssign) return
    setAssigneesLoading(true)
    void apiClient
      .get<{ assignees: ConversationAssignee[] }>('/api/conversations/assignees')
      .then((result) => {
        setAssigneesLoading(false)
        if (!result.ok) {
          notify.error(result.error)
          return
        }
        setAssignees(result.data.assignees)
      })
  }, [assigneePickerOpen, assignContext, bulkActionsOpen, canAssign])

  async function onAssign(
    assignedUserId: number | null,
    conversationId?: number | null,
  ): Promise<boolean> {
    const convId =
      conversationId ??
      assignContext?.conversationId ??
      detail?.conversation.id ??
      selectedId
    if (!convId || convId <= 0) return false
    const save = async (confirmed?: { confirm_contacted: true; reason: string }) => {
      setAssignSaving(true)
      const saved = await apiClient.patch<{
        assigned_user_id: number | null
        assigned_user_label: string | null
      }>(`/api/conversations/${convId}/assign`, { assigned_user_id: assignedUserId, ...confirmed })
      setAssignSaving(false)
      return saved
    }
    let result = await save()
    if (!result.ok && result.code === 'lead_contactado') {
      const reason = await confirmWithReason({
        title: 'Este lead ya fue contactado',
        description: result.error,
        reasonLabel: 'Motivo del cambio',
        confirmLabel: 'Sí, reasignar',
      })
      if (!reason) return false
      result = await save({ confirm_contacted: true, reason })
    }
    if (!result.ok) {
      notify.error(result.error)
      return false
    }
    const fromActions = assignContext?.returnToActions
    setAssignContext(null)
    if (fromActions) setActionsContext(null)
    notify.success(
      assignedUserId == null ? 'Chat sin asignar' : 'Chat asignado',
    )
    if (selectedId === convId) void loadDetail(convId)
    void loadList()
    return true
  }

  async function onResumeOne() {
    if (!detailCycleId) return
    const cycleId = detailCycleId
    setResumingOne(true)
    const result = await apiClient.post<{ cycle: OneCycleSummary | null }>('/api/leads/one/cycle/resume', { waCycleId: cycleId })
    setResumingOne(false)
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    notify.success('Lead retomado: ya está abierto en ONE')
    if (detailRef.current?.contact?.lead_cycle_id === cycleId) setDetailOneCycle(result.data.cycle)
  }

  const segments = list?.segments ?? []
  const assignableSegments = useMemo(() => list?.assignable_segments ?? [], [list?.assignable_segments])
  const canBulkSelect =
    canAssign || assignableSegments.length > 0 || bulkAttrDefs.length > 0
  const allowBulkUnassign = !['educacion'].includes(
    user?.area ?? '',
  )
  const bulkSegmentOptions = useMemo(
    () =>
      assignableSegments.map((seg) => ({
        slug: seg.slug,
        label: seg.label,
        group: (seg.assignment_group ?? '').trim() || undefined,
      })),
    [assignableSegments],
  )

  function contactIdForBulk(item: InboxListItem): number | null {
    if (item.contact_id && item.contact_id > 0) return item.contact_id
    return null
  }

  function toggleContactSelection(contactId: number) {
    setSelectedContactIds((prev) => {
      const next = new Set(prev)
      if (next.has(contactId)) next.delete(contactId)
      else next.add(contactId)
      return next
    })
  }

  function selectAllVisibleContacts() {
    if (!list) return
    const ids = list.items
      .map((item) => contactIdForBulk(item))
      .filter((id): id is number => id != null)
    setSelectedContactIds(new Set(ids))
  }

  function clearContactSelection() {
    setSelectedContactIds(new Set())
  }

  async function applyBulkSegment(segmentSlug: string): Promise<boolean> {
    if (!segmentSlug || selectedContactIds.size === 0) return false
    setBulkBusy(true)
    const res = await apiClient.post<{ updated: number }>(
      '/api/contacts/bulk-add-segment',
      {
        segment_slug: segmentSlug,
        contact_ids: [...selectedContactIds],
        assignable_only: true,
      },
    )
    setBulkBusy(false)
    if (!res.ok) {
      notify.error(res.error)
      return false
    }
    notify.success(`Segmento aplicado a ${res.data.updated} contacto(s)`)
    void loadList({ silent: true })
    return true
  }

  async function applyBulkAttribute(
    attrKey: string,
    attrValue: string,
  ): Promise<boolean> {
    if (!attrKey || selectedContactIds.size === 0) return false
    setBulkBusy(true)
    const res = await apiClient.post<{ updated: number }>(
      '/api/contacts/bulk-set-attribute',
      {
        attr_key: attrKey,
        attr_value: attrValue,
        contact_ids: [...selectedContactIds],
      },
    )
    setBulkBusy(false)
    if (!res.ok) {
      notify.error(res.error)
      return false
    }
    notify.success(`Atributo aplicado a ${res.data.updated} contacto(s)`)
    void loadList({ silent: true })
    return true
  }

  async function applyBulkAssign(
    assignedUserId: number | null,
  ): Promise<boolean> {
    if (!canAssign || selectedContactIds.size === 0) return false
    if (assignedUserId == null && !allowBulkUnassign) return false
    setBulkBusy(true)
    const res = await apiClient.post<{ updated: number; contacted?: number }>(
      '/api/conversations/bulk-assign',
      {
        contact_ids: [...selectedContactIds],
        assigned_user_id: assignedUserId,
      },
    )
    setBulkBusy(false)
    if (!res.ok) {
      notify.error(res.error)
      return false
    }
    notify.success(
      assignedUserId == null
        ? `${res.data.updated} chat(s) sin asignar`
        : `${res.data.updated} chat(s) asignado(s)`,
    )
    if (res.data.contacted) {
      notify.error(`${res.data.contacted} sin mover: otro asesor ya los contactó. Reasígnalos uno por uno, con un motivo.`)
    }
    if (selectedId) void loadDetail(selectedId)
    void loadList({ silent: true })
    return true
  }

  function onBulkActionsOpenChange(open: boolean) {
    setBulkActionsOpen(open)
    if (!open) clearContactSelection()
  }

  const displayName = (item: InboxListItem) => {
    const crmName = String(item.contact_name ?? '').trim()
    return chatDisplayName({
      phone: item.phone,
      contactName: crmName,
      profileName: item.wa_profile_name,
      username: item.wa_username,
    })
  }

  if (error && !list) {
    return (
      <div className="space-y-3 p-4">
        <p className="text-muted">No se pudo cargar</p>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            setError('')
            void loadList()
          }}
        >
          Reintentar
        </Button>
      </div>
    )
  }

  const chatFilterLabels: Record<string, string> = {
    all: 'Todos', mine: 'Mis chats', unassigned: 'Sin asignar', unread: 'Sin leer',
    unanswered: 'Sin responder', bot: 'Bot', human: 'Atención humana',
    archived: 'Archivados', archived_auto: 'Archivados sin respuesta', archived_manual: 'Archivados manuales',
  }
  function selectedSegmentLabel(token: string) {
    if (token === '__none__') return 'Sin segmento'
    const segment = segments.find(item => token.startsWith('id:') ? item.id === Number(token.slice(3)) : item.slug === token)
    if (!segment) return 'Segmento seleccionado'
    const category = segment.category === 'general' ? 'General' : segment.category?.toUpperCase()
    return canonicalArea(user?.area ?? '') === 'educacion' && category ? category + ' · ' + segment.label : segment.label
  }
  const segmentFilterOptions = segments.map(segment => ({
    ...segment,
    slug: segment.id ? 'id:' + segment.id : segment.slug,
    group: canonicalArea(user?.area ?? '') === 'educacion'
      ? segment.category === 'general' ? 'General' : segment.category?.toUpperCase()
      : undefined,
  }))
  const showLineFilter = inboxLines.length > 1
  const lineFilterMixesCategories = new Set(inboxLines.map((line) => line.category)).size > 1
  const selectedLine = lineFilter != null
    ? inboxLines.find((line) => line.id === lineFilter) ?? null
    : null
  const placeFilters = ['mine', 'unassigned', 'all'] as const
  const focusFilters: Array<'unread' | 'unanswered' | 'bot'> = [
    'unread',
    'unanswered',
    ...(list?.ai_area_enabled || chatFilter === 'bot' ? ['bot' as const] : []),
  ]
  const archiveKinds = ['archived', 'archived_auto', 'archived_manual'] as const
  const archiveKindLabels = {
    archived: 'Todos',
    archived_auto: 'Sin respuesta',
    archived_manual: 'Manuales',
  } as const
  const dateRangeChip = dateRange === 'custom'
    ? ([explicitFrom ? 'Desde ' + explicitFrom : '', explicitTo ? 'Hasta ' + explicitTo : ''].filter(Boolean).join(' · ') || 'Personalizado')
    : dateRange === 'all' ? (searchQuery ? '' : 'Todo el historial')
      : dateRange === 'default' ? '' : INBOX_DATE_PRESETS[dateRange]
  const refineFilterCount =
    selectedSegments.length +
    (windowMaxFilter != null ? 1 : 0) +
    (lineFilter != null ? 1 : 0) +
    (dateRangeChip ? 1 : 0) +
    excludedSegments.length +
    idFilterCount
  const searching = searchInput.trim().length > 0
  const activeDetail = detail && detail.conversation.id === selectedId ? detail : null
  const currentItems = listMatchesFilters && list ? list.items : []
  const position = currentItems.findIndex(item => item.id === selectedId)
  const commands: PaletteAction[] = [{ label: 'Lectura del chat', icon: <Type />, run: openReading }]
  const toggleInfo = () => setShowInfo(open => !open)
  if (activeDetail) {
    commands.push({ label: showInfo ? 'Cerrar ficha del contacto' : 'Ver ficha del contacto',
      icon: <PanelRight />, shortcut: 'Alt + I', run: toggleInfo })
    const conversation = activeDetail.conversation
    if (canAssign && conversation.id > 0) {
      commands.push({ label: 'Asignar asesor', icon: <UserRound />, shortcut: 'Alt + A',
        run: () => openAssignSheet({
          conversationId: conversation.id, heading: detailHeading,
          phone: conversation.phone || '', assignedUserId: conversation.assigned_user_id,
        }) })
    }
  }
  const previous = currentItems[position - 1]
  const next = currentItems[position + 1]
  if (previous) commands.push({ label: 'Chat anterior', icon: <ArrowUp />, shortcut: 'Alt + ↑', run: () => void onSelectItem(previous) })
  if (next) commands.push({ label: position < 0 ? 'Primer chat' : 'Chat siguiente', icon: <ArrowDown />, shortcut: 'Alt + ↓', run: () => void onSelectItem(next) })
  for (const key of [...placeFilters, ...focusFilters]) {
    commands.push({ label: chatFilterLabels[key], icon: <MessageCircle />, run: () => setChatFilter(key) })
  }

  function openCurrentContact() {
    if (!activeDetail) return
    const c = activeDetail.conversation
    openContactSheet({
      mode: c.contact_id ? 'edit' : 'create', contactId: c.contact_id,
      phone: c.phone || '', whatsappUserId: c.whatsapp_user_id, prefillName: c.wa_profile_name ?? '',
    })
  }

  const filterPills = (
    <>
      <div className="inbox-quick-views" role="group" aria-label="Vistas de chats" data-inbox-guide="inbox-views">
        {placeFilters.map(key => (
          <InboxChatFilterChip key={key} active={chatFilter === key} onClick={() => setChatFilter(key)}>
            {chatFilterLabels[key]}
          </InboxChatFilterChip>
        ))}
        {focusFilters.map(key => (
          <InboxChatFilterChip key={key} active={chatFilter === key} onClick={() => setChatFilter(key)}>
            {chatFilterLabels[key]}{key === 'unread' && list?.unread_count ? ` (${list.unread_count})` : ''}
          </InboxChatFilterChip>
        ))}
        <InboxChatFilterChip
          active={isArchivedChatFilter(chatFilter)}
          onClick={() => setChatFilter(isArchivedChatFilter(chatFilter) ? 'all' : 'archived')}
        >
          Archivo{list?.archived_count ? ` (${list.archived_count})` : ''}
        </InboxChatFilterChip>
      </div>
      {isArchivedChatFilter(chatFilter) ? (
        <div className={chatFilterRowClass} role="group" aria-label="Tipo de archivo">
          {archiveKinds.map(key => (
            <InboxChatFilterChip key={key} active={chatFilter === key} onClick={() => setChatFilter(key)}>
              {archiveKindLabels[key]}
            </InboxChatFilterChip>
          ))}
        </div>
      ) : null}
      <div className="inbox-filters space-y-2">
        <div className="inbox-search-row">
          <WaCommandPalette user={user} actions={commands}
            views={savedViews.map(view => ({
              label: view.name, icon: <Star fill={view.favorite ? 'currentColor' : 'none'} />,
              run: () => applySavedView(view.query),
            }))}
            chats={() => currentItems.map(item => ({
              label: displayName(item), id: String(item.id), icon: <MessageCircle />,
              hint: chatSecondaryLabel(item.phone, item.wa_username), run: () => void onSelectItem(item),
            }))}
          />
          <input type="search" data-inbox-guide="inbox-search" value={searchInput} onChange={e => setSearchInput(e.target.value)}
            onKeyDown={onSearchKeyDown} placeholder="Buscar chats…" className="inbox-search-input" aria-label="Buscar en chats" />
          {savedViewsKey && canSaveView ? (
            <InboxSaveViewButton
              views={savedViews}
              saveViews={saveViews}
              getQuery={currentSavedViewQuery}
            />
          ) : null}
          <Popover>
            <PopoverTrigger asChild>
              <Button type="button" size="sm" variant={refineFilterCount ? 'secondary' : 'outline'} data-inbox-guide="inbox-filters">
                Filtros{refineFilterCount ? ' · ' + refineFilterCount : ''}
              </Button>
            </PopoverTrigger>
            <PopoverContent side="right" align="start" sideOffset={16} collisionPadding={12} className="w-80 max-w-[calc(100vw-24px)] max-h-[70vh] overflow-y-auto space-y-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">Filtros de chats</p>
                <button type="button" className="text-sm text-muted underline" onClick={clearRefineFilters}>Restablecer</button>
              </div>
              {showLineFilter ? (
                <fieldset className="inbox-filter-group space-y-2">
                  <legend>Línea</legend>
                  <select
                    className="inbox-filter-control w-full"
                    aria-label="Filtrar por línea de WhatsApp"
                    value={lineFilter ?? ''}
                    onChange={(e) =>
                      setLineFilter(e.target.value ? Number(e.target.value) : null)
                    }
                  >
                    <option value="">Todas</option>
                    {inboxLines.map((line) => (
                      <option key={line.id} value={line.id}>
                        {lineFilterMixesCategories
                          ? `${line.category_label} · ${inboxLineLabel(line)}`
                          : inboxLineLabel(line)}
                      </option>
                    ))}
                  </select>
                </fieldset>
              ) : null}
              <fieldset className="inbox-filter-group space-y-2"><legend>Clasificación · Segmentos</legend>
          <SegmentFilterSelect
            segments={segmentFilterOptions}
            selectedSlugs={selectedSegments}
            onToggle={toggleSegment}
            onClearAll={() => clearParams('segment', 'exclude_segment')}
            excludedSlugs={excludedSegments}
            onToggleExclude={toggleExcludedSegment}
            ariaLabel="Incluir o excluir segmentos"
          />
              </fieldset>
              {canAssign ? (
                <fieldset className="inbox-filter-group space-y-2"><legend>Asesor</legend>
                  <SegmentFilterSelect
                    noun="Asesores" segments={assigneeOptions} showNoneOption={false}
                    selectedSlugs={idFilters.assignee} onToggle={(id) => toggleSegmentParam('assignee', id)}
                    excludedSlugs={idFilters.exclude_assignee} onToggleExclude={(id) => toggleSegmentParam('exclude_assignee', id)}
                    onClearAll={() => clearParams('assignee', 'exclude_assignee')}
                    ariaLabel="Incluir o excluir asesores"
                  />
                </fieldset>
              ) : null}
              <fieldset className="inbox-filter-group space-y-2"><legend>Estado del lead</legend>
                <SegmentFilterSelect
                  noun="Estados" segments={statusOptions} showNoneOption={false}
                  selectedSlugs={idFilters.status} onToggle={(id) => toggleSegmentParam('status', id)}
                  excludedSlugs={idFilters.exclude_status} onToggleExclude={(id) => toggleSegmentParam('exclude_status', id)}
                  onClearAll={() => clearParams('status', 'exclude_status')}
                  ariaLabel="Incluir o excluir estados"
                />
              </fieldset>
              <fieldset className="inbox-filter-group space-y-2"><legend>Tiempo · Último mensaje</legend>
                <InboxDateRangeFilter
                  range={dateRange} from={explicitFrom} to={explicitTo} searching={Boolean(searchQuery)}
                  onChange={setDateRangeFilter}
                />
                {!isArchivedChatFilter(chatFilter) ? <label className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-1"><Clock size={14} /> Ventana restante</span>
                  <select className="inbox-filter-control" aria-label="Horas restantes de ventana" value={windowMaxFilter ?? ''}
                    onChange={e => setWindowMaxFilter(e.target.value ? Number(e.target.value) as WindowMaxFilter : null)}>
                    <option value="">Todas</option>{WINDOW_MAX_BUCKETS.map(hours => <option key={hours} value={hours}>≤{hours}h</option>)}
                  </select>
                </label> : null}
              </fieldset>
            </PopoverContent>
          </Popover>
        </div>
        {searching ? (
          <div className="inbox-search-options" role="group" aria-label="Alcance de la búsqueda">
            <label title="Busca también en el texto de los mensajes (mín. 4 caracteres, o 3 dígitos de teléfono)">
              <input
                type="checkbox"
                checked={inboxSearchMessagesParam(searchParams)}
                onChange={(e) => setSearchMessages(e.target.checked)}
              />
              Incluir mensajes
            </label>
            <label title="Sin límite de fechas. Por defecto la búsqueda mira los últimos 30 días.">
              <input
                type="checkbox"
                checked={dateRange === 'all'}
                onChange={(e) => setSearchAllHistory(e.target.checked)}
              />
              Todo el historial
            </label>
            {searchQuery && inboxSearchMessagesParam(searchParams) && !inboxSearchMayScanMessages(searchQuery, true) ? (
              <span>Escribe al menos 4 caracteres (o 3 dígitos) para buscar en mensajes.</span>
            ) : null}
            {searchQuery && dateRange === 'default' ? (
              <span>Últimos 30 días.</span>
            ) : null}
          </div>
        ) : null}
        {savedViewsKey ? (
          <InboxSavedViewShortcuts
            views={savedViews}
            saveViews={saveViews}
            onApply={applySavedView}
          />
        ) : null}
        <div className="inbox-active-filters" aria-label="Filtros activos">
          {chatFilter === 'human' ? <button type="button" className="inbox-filter-chip" onClick={() => setChatFilter('all')} aria-label="Quitar filtro Atención humana">Atención humana <X size={14} /></button> : null}
          {selectedSegments.map(slug => <button key={slug} type="button" className="inbox-filter-chip" onClick={() => toggleSegment(slug)} aria-label={'Quitar segmento ' + selectedSegmentLabel(slug)}>{selectedSegmentLabel(slug)} <X size={14} /></button>)}
          {(['assignee', 'status'] as const).flatMap(key => [
            ...idFilters[key].map(id => <button key={key + id} type="button" className="inbox-filter-chip" onClick={() => toggleSegmentParam(key, id)} aria-label={'Quitar filtro ' + idFilterLabel(key, id)}>{idFilterLabel(key, id)} <X size={14} /></button>),
            ...idFilters[`exclude_${key}`].map(id => <button key={'exclude-' + key + id} type="button" className="inbox-filter-chip" onClick={() => toggleSegmentParam(`exclude_${key}`, id)} aria-label={'Quitar exclusión ' + idFilterLabel(key, id)}>Excluir {idFilterLabel(key, id)} <X size={14} /></button>),
          ])}
          {excludedSegments.map(slug => <button key={'exclude-' + slug} type="button" className="inbox-filter-chip" onClick={() => toggleExcludedSegment(slug)} aria-label={'Quitar exclusión ' + selectedSegmentLabel(slug)}>Excluir {selectedSegmentLabel(slug)} <X size={14} /></button>)}
          {lineFilter != null ? (
            <button
              type="button"
              className="inbox-filter-chip"
              onClick={() => setLineFilter(null)}
              aria-label="Quitar filtro de línea"
            >
              {selectedLine
                ? (lineFilterMixesCategories
                  ? `${selectedLine.category_label} · ${inboxLineLabel(selectedLine)}`
                  : inboxLineLabel(selectedLine))
                : 'Línea'} <X size={14} />
            </button>
          ) : null}
          {windowMaxFilter != null ? <button type="button" className="inbox-filter-chip" onClick={() => setWindowMaxFilter(null)} aria-label="Quitar filtro de ventana">Ventana ≤{windowMaxFilter}h <X size={14} /></button> : null}
          {dateRangeChip ? <button type="button" className="inbox-filter-chip" onClick={() => setDateRangeFilter('default')} aria-label="Quitar filtro de fechas">{dateRangeChip} <X size={14} /></button> : null}
        </div>
      </div>
      {canBulkSelect && selectedContactIds.size > 0 ? (
        <div className="flex flex-wrap items-center gap-1 px-3 py-1 text-xs">
          <button
            type="button"
            className="small-btn compact"
            onClick={selectAllVisibleContacts}
          >
            Seleccionar página
          </button>
          <button
            type="button"
            className="small-btn compact"
            onClick={clearContactSelection}
          >
            Cancelar selección
          </button>
          <button
            type="button"
            className="small-btn primary compact"
            disabled={selectedContactIds.size === 0}
            onClick={() => setBulkActionsOpen(true)}
          >
            Acciones
            {selectedContactIds.size > 0 ? ` (${selectedContactIds.size})` : ''}
          </button>
        </div>
      ) : null}
    </>
  )

  return (
    <InboxWorkspace storageKey={`mali.inbox.layout:${user?.id}:${user?.area}`} close={() => setShowInfo(false)}
      info={showInfo && activeDetail ? (
        <ContactSummary detail={activeDetail} heading={detailHeading} segments={segments}
          education={canonicalArea(user?.area ?? '') === 'educacion'}
          onEdit={() => {
            if (window.innerWidth < 1280) setShowInfo(false)
            openCurrentContact()
          }} />
      ) : null}>
      <WaSidebar
        title={
          listBusy
            ? 'Chats (buscando…)'
            : listCount != null
              ? `Chats (${listCount})`
              : 'Chats'
        }
        className="relative conversations-inbox-sidebar"
        actions={
          <>
          <InboxDensityButton />
          <InboxGuideButton label="Ver guía de la bandeja" onClick={(trigger) => void startGuide('inbox', trigger)} />
          {selectedId == null && (
            <Button
              size="sm"
              variant="ghost"
              className="inbox-guide-mobile-control"
              ref={mobileExampleTrigger}
              onClick={() => {
                setShowSummary(false)
                setShowMobileExample(true)
                requestAnimationFrame(() => mobileExampleBack.current?.focus())
              }}
            >
              Ver ejemplo
            </Button>
          )}
          {serviceReplies ? <Popover><PopoverTrigger asChild>
            <button type="button" className="small-btn compact" aria-label="Ver consumo mensual de respuestas" title="Consumo mensual"><Gauge size={16} /></button>
          </PopoverTrigger><PopoverContent side="right" align="start" sideOffset={16} collisionPadding={12} className="w-80 max-w-[calc(100vw-24px)] p-0">
            <div className="border-b border-line px-3 py-2.5">
              <p className="text-sm font-medium">Consumo mensual</p>
              <p className="text-xs text-muted">{serviceReplyMonthTitle(serviceReplies.monthLabel)}</p>
            </div>
            {serviceReplies.lines.length === 0 ? (
              <p className="px-3 py-2.5 text-xs text-muted">No hay números en esta selección.</p>
            ) : (
              <div className="max-h-[min(360px,calc(100vh-96px))] overflow-y-auto">
                <ServiceReplyQuotaList lines={serviceReplies.lines} />
              </div>
            )}
          </PopoverContent></Popover> : null}
          <InboxAlertsCenter
            browserNotify={{
              supported: browserNotifySupported,
              permission: browserNotifyPermission,
              active: browserNotifyActive,
              enable: enableBrowserNotify,
              disable: disableBrowserNotify,
            }}
          />
          </>
        }
        filters={filterPills}
        floating={
          listCanScroll ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className={`inbox-chat-list-scroll-btn absolute z-10 size-8 rounded-full p-0 shadow-md${
                listMatchesFilters && listPages > 1
                  ? ' inbox-chat-list-scroll-btn--above-pager'
                  : ''
              }`}
              onClick={scrollChatListEdge}
              aria-label={listScrollAtEnd ? 'Ir al inicio de la lista' : 'Ir al final de la lista'}
              title={listScrollAtEnd ? 'Ir al inicio' : 'Ir al final'}
            >
              {listScrollAtEnd ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
            </Button>
          ) : null
        }
        footer={
          listMatchesFilters && listPages > 1 ? (
            <div className="inbox-chat-list-pager inbox-chat-list-pager--sticky" role="navigation" aria-label="Paginación de chats">
              <button
                type="button"
                disabled={listPage <= 1}
                onClick={() => goToPage(listPage - 1)}
                className="small-btn"
                aria-label="Página anterior"
              >
                <ChevronLeft size={18} />
              </button>
              {chatListPageItems(listPage, listPages).map((item, idx) =>
                item === 'ellipsis' ? (
                  <span key={`e-${idx}`} className="inbox-chat-list-pager-ellipsis muted">
                    …
                  </span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    className={`small-btn${item === listPage ? ' primary' : ''}`}
                    aria-current={item === listPage ? 'page' : undefined}
                    onClick={() => {
                      if (item !== listPage) goToPage(item)
                    }}
                  >
                    {item}
                  </button>
                ),
              )}
              <button
                type="button"
                disabled={listPage >= listPages}
                onClick={() => goToPage(listPage + 1)}
                className="small-btn"
                aria-label="Página siguiente"
              >
                <ChevronRight size={18} />
              </button>
            </div>
          ) : null
        }
      >
        <ul className={`inbox-chat-list${showStaleList ? ' is-searching' : ''}`}>
          {!list ? (
            <li className="inbox-empty-list">Cargando…</li>
          ) : listBusy && !showStaleList ? (
            <li className="inbox-empty-list">Buscando…</li>
          ) : listMatchesFilters && list.items.length === 0 ? (
            <li className="inbox-empty-list">
              <span>No hay conversaciones.</span>
              {hasActiveListFilters ? (
                <button
                  type="button"
                  className="small-btn compact mt-2"
                  onClick={clearListFilters}
                >
                  Limpiar filtros
                </button>
              ) : null}
            </li>
          ) : (
            (listMatchesFilters || showStaleList ? list.items : []).map((item, index) => {
              const active = selectedId === item.id
              const crmName = String(item.contact_name ?? '').trim()
              const waAlias = String(item.wa_profile_name ?? '').trim()
              const name = displayName(item)
              const secondaryLabel = chatSecondaryLabel(item.phone, item.wa_username)
              const hasContactName = Boolean(crmName)
              const hasWaAlias = !hasContactName && Boolean(waAlias || item.wa_username)
              const showPhoneRow = hasContactName || hasWaAlias || !item.phone
              const leadScore = item.contact_lead_score
              const hasConversation = !item.is_virtual
              const actionsCtx =
                detail &&
                !item.is_virtual &&
                detail.conversation.id === item.id
                  ? chatActionsFromDetail(detail, name, list!.ai_area_enabled)
                  : chatActionsFromListItem(item, list!.ai_area_enabled, name)
              const windowHours = !item.is_virtual
                ? windowRemainingHoursLabel(
                    item.user_service_window_open,
                    item.last_user_message_at,
                  )
                : null
              const replyStatus = chatListReplyStatus(
                item.last_user_message_at,
                item.last_outbound_message_at,
                { windowOpen: item.user_service_window_open },
              )
              const waiting = !item.is_virtual && replyStatus?.symbol === '⏳' && !item.archived
              const urgent = waiting && (windowHours === '1h' || windowHours === '2h')
              const previewText = listPreviewText(item.preview)
              const modeStatus = String(item.conversation_status ?? '').toLowerCase()
              return (
                <ContextMenu key={item.id}>
                  <ContextMenuTrigger asChild>
                    <li
                      data-priority={urgent ? 'urgent' : waiting ? 'waiting' : undefined}
                      data-inbox-guide={index === 0 ? 'inbox-conversations' : undefined}
                      className={`inbox-chat-item ${item.inbox_unread ? 'inbox-chat-item--unread' : ''} ${active ? 'is-active' : ''}`}
                    >
                      <div className="inbox-chat-item-shell">
                        {item.line_label ||
                        item.line_program ||
                        item.line_display_phone ||
                        item.assigned_user_label ? (
                          <div className="inbox-chat-item-meta">
                            {item.line_label || item.line_program || item.line_display_phone ? (
                              <span className="inbox-chat-line" title={item.line_display_phone || undefined}>
                                <InboxWhatsAppIcon />
                                <span className="inbox-chat-line-identity">
                                  <span>
                                    {item.line_label ||
                                      item.line_program?.toUpperCase() ||
                                      'Línea de WhatsApp'}
                                  </span>
                                  {item.line_display_phone ? (
                                    <>
                                      <span className="inbox-chat-line-sep" aria-hidden>
                                        ·
                                      </span>
                                      <span className="inbox-chat-line-phone">
                                        {displayPhoneNumber(item.line_display_phone)}
                                      </span>
                                    </>
                                  ) : null}
                                </span>
                              </span>
                            ) : (
                              <span />
                            )}
                            {item.assigned_user_label ? (
                              <span
                                className="inbox-chat-assignee"
                                title={`Asignado a ${item.assigned_user_label}`}
                              >
                                <UserRound size={14} />
                                <span>{item.assigned_user_label}</span>
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void onSelectItem(item)}
                          aria-current={active ? true : undefined}
                          className="inbox-chat-item-btn"
                        >
                          <span className="inbox-chat-item-primary">
                            <span className="inbox-chat-avatar-wrap">
                              {canBulkSelect && contactIdForBulk(item) != null ? (
                                <label
                                  className={`inbox-chat-item-check ${selectedContactIds.has(contactIdForBulk(item)!) ? 'is-selected' : ''}`}
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={selectedContactIds.has(contactIdForBulk(item)!)}
                                    onChange={() => toggleContactSelection(contactIdForBulk(item)!)}
                                    onClick={(event) => event.stopPropagation()}
                                    aria-label={`Seleccionar ${name}`}
                                  />
                                </label>
                              ) : null}
                              <span
                                className={`inbox-chat-avatar ${
                                  !item.is_virtual
                                    ? item.user_service_window_open
                                      ? 'inbox-chat-avatar--window-open'
                                      : 'inbox-chat-avatar--window-closed'
                                    : ''
                                }`}
                                aria-hidden
                                title={
                                  !item.is_virtual
                                    ? item.user_service_window_open
                                      ? windowHours
                                        ? `Ventana 24h abierta (${windowHours})`
                                        : 'Ventana 24h abierta'
                                      : 'Ventana 24h cerrada'
                                    : undefined
                                }
                              >
                                {inboxInitials(name, item.phone)}
                                {!item.is_virtual && !item.user_service_window_open ? (
                                  <span className="inbox-chat-avatar-lock" aria-hidden>
                                    <LockKeyhole size={14} />
                                  </span>
                                ) : null}
                                {windowHours ? (
                                  <span className="inbox-chat-avatar-hours" aria-hidden>
                                    {windowHours}
                                  </span>
                                ) : null}
                              </span>
                            </span>
                            <span className="inbox-chat-link-main">
                              <span className="inbox-chat-row-top">
                                <span className="inbox-chat-title-line">
                                  <span
                                    className={`inbox-chat-title${hasWaAlias ? ' muted' : ''}`}
                                  >
                                    {name}
                                  </span>
                                  {!showPhoneRow && leadScore ? (
                                    <LeadScoreBadge score={leadScore} />
                                  ) : null}
                                </span>
                              </span>
                              {showPhoneRow ? (
                                <span className="inbox-chat-phone-row">
                                  {(!secondaryLabel.startsWith('@') || secondaryLabel !== name) ? (
                                    <span className="inbox-chat-phone">{secondaryLabel}</span>
                                  ) : null}
                                  {leadScore ? <LeadScoreBadge score={leadScore} /> : null}
                                  <ConversationBadges
                                    status={item.conversation_status}
                                    assignedUserLabel={item.assigned_user_label}
                                    hideAssignee
                                    archived={item.archived}
                                    unanswered={!item.last_user_message_at}
                                  />
                                </span>
                              ) : (
                                <ConversationBadges
                                  status={item.conversation_status}
                                  assignedUserLabel={item.assigned_user_label}
                                  hideAssignee
                                  archived={item.archived}
                                  unanswered={!item.last_user_message_at}
                                />
                              )}
                              <span className="inbox-chat-row-mid">
                                <span className="inbox-chat-preview" title={previewText}>
                                  {previewText}
                                </span>
                              </span>
                            </span>
                          </span>
                        </button>
                        <div className="inbox-chat-side">
                          {item.inbox_unread ? (
                            <span
                              className={`inbox-unread-dot ${(item.unread_message_count ?? 0) > 0 ? 'inbox-unread-dot--count' : ''}`}
                              title={
                                item.unread_message_count
                                  ? `${item.unread_message_count} mensajes sin leer`
                                  : 'No leído'
                              }
                              aria-label={
                                item.unread_message_count
                                  ? `${item.unread_message_count} mensajes sin leer`
                                  : 'No leído'
                              }
                            >
                              {(item.unread_message_count ?? 0) > 0
                                ? (item.unread_message_count ?? 0) > 99
                                  ? '99+'
                                  : item.unread_message_count
                                : null}
                            </span>
                          ) : null}
                          <span
                            className="inbox-chat-msg-times"
                            title={[
                              `Actividad: ${formatChatListTime(item.last_message_at)}`,
                              `Entrante: ${formatChatListTime(item.last_user_message_at)}`,
                              `Saliente: ${formatChatListTime(item.last_outbound_message_at)}`,
                              replyStatus?.title,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          >
                            <span className="inbox-chat-msg-time">
                              {formatChatListTime(item.last_message_at)}
                            </span>
                            {replyStatus ? (
                              <span
                                className={`inbox-chat-msg-time inbox-chat-msg-time--lag${
                                  replyStatus.symbol === '⏳' ? ' is-waiting' : ''
                                }`}
                              >
                                {urgent ? <ClockAlert size={14} /> : replyStatus.symbol === '⏳' ? <Hourglass size={14} /> : <Timer size={14} />}
                                <span className="sr-only">{replyStatus.title}</span>
                                {urgent ? 'Cierra en ≤' + windowHours : <span aria-hidden>{replyStatus.label}</span>}
                              </span>
                            ) : null}
                          </span>
                          <button
                            type="button"
                            className="inbox-chat-item-more"
                            aria-label="Opciones del chat"
                            title="Opciones del chat"
                            onClick={(event) => {
                              event.stopPropagation()
                              openChatActions(actionsCtx)
                            }}
                          >
                            <EllipsisVertical size={16} />
                          </button>
                        </div>
                      </div>
                      {item.contact_segment_slugs.length > 0 ? <InboxSegmentSummary items={item.contact_segment_slugs.map(slug => ({ slug, label: segmentLabel(slug, segments), color: segmentColorKey(slug, segments) }))} /> : null}
                    </li>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="w-52">
                    <ContextMenuGroup>
                      <ContextMenuLabel className="truncate normal-case">
                        {name}
                      </ContextMenuLabel>
                      {canOpenListContact(item.contact_id, item.phone) ? (
                        <ContextMenuItem
                          onSelect={() =>
                            openAfterContextMenu(() =>
                              openContactSheet({
                                mode: item.contact_id ? 'edit' : 'create',
                                contactId: item.contact_id,
                                phone: item.phone || '',
                                whatsappUserId: item.whatsapp_user_id,
                                prefillName: waAlias,
                              }),
                            )
                          }
                        >
                          {item.contact_id ? 'Editar contacto' : 'Guardar contacto'}
                        </ContextMenuItem>
                      ) : null}
                      {hasConversation && canAssign ? (
                        <ContextMenuItem
                          onSelect={() =>
                            openAfterContextMenu(() =>
                              openAssignSheet({
                                conversationId: item.id,
                                heading: name,
                                phone: item.phone || '',
                                assignedUserId: item.assigned_user_id,
                              }),
                            )
                          }
                        >
                          Asignar asesor
                        </ContextMenuItem>
                      ) : null}
                      {item.contact_id ? (
                        <ContextMenuItem
                          onSelect={() =>
                            openAfterContextMenu(() =>
                              openLeadStatusSheet({
                                contactId: item.contact_id!,
                                conversationId: hasConversation ? item.id : null,
                                heading: name,
                                phone: item.phone || '',
                                leadStatusId: null,
                                leadStatusLabel: null,
                                category: item.line_program || 'general',
                              }),
                            )
                          }
                        >
                          Estado del lead
                        </ContextMenuItem>
                      ) : null}
                    </ContextMenuGroup>
                    {hasConversation ? (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuGroup>
                          {item.last_user_message_at && !item.archived ? (
                            <ContextMenuItem
                              onSelect={() => void onSetArchived(true, item.id)}
                            >
                              Archivar chat
                            </ContextMenuItem>
                          ) : null}
                          {item.archived && item.last_user_message_at ? (
                            <ContextMenuItem
                              onSelect={() => void onSetArchived(false, item.id)}
                            >
                              Desarchivar chat
                            </ContextMenuItem>
                          ) : null}
                          <ContextMenuItem
                            onSelect={() => void onMarkUnread(item.id)}
                          >
                            Marcar como no leído
                          </ContextMenuItem>
                          <ContextMenuItem
                            onSelect={() => {
                              void apiClient.download(
                                `/api/conversations/${item.id}/export`,
                              )
                            }}
                          >
                            Descargar Excel
                          </ContextMenuItem>
                        </ContextMenuGroup>
                      </>
                    ) : null}
                    {hasConversation && list.ai_area_enabled ? (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuSub>
                          <ContextMenuSubTrigger>Modo</ContextMenuSubTrigger>
                          <ContextMenuSubContent className="w-36">
                            <ContextMenuRadioGroup
                              value={
                                modeStatus === 'bot' || modeStatus === 'human'
                                  ? modeStatus
                                  : undefined
                              }
                              onValueChange={(value: string) => {
                                if (value === 'bot' || value === 'human') {
                                  void onModeChange(value, item.id)
                                }
                              }}
                            >
                              <ContextMenuRadioItem value="bot">Bot</ContextMenuRadioItem>
                              <ContextMenuRadioItem value="human">
                                Asesor
                              </ContextMenuRadioItem>
                            </ContextMenuRadioGroup>
                          </ContextMenuSubContent>
                        </ContextMenuSub>
                      </>
                    ) : null}
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      onSelect={() =>
                        openAfterContextMenu(() => openChatActions(actionsCtx))
                      }
                    >
                      Más opciones…
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              )
            })
          )}
        </ul>
      </WaSidebar>

      <WaMainPane className={mobileExampleOpen ? 'inbox-main--example-open' : ''}>
        {mobileExampleOpen && (
          <div className="inbox-guide-mobile-control border-b border-line p-2">
            <Button
              size="sm"
              variant="ghost"
              ref={mobileExampleBack}
              onClick={() => {
                setShowMobileExample(false)
                setShowSummary(false)
                requestAnimationFrame(() => mobileExampleTrigger.current?.focus())
              }}
            >
              Volver a chats
            </Button>
          </div>
        )}
        {selectedId == null ? (
          showSummary ? <Suspense fallback={<p className="p-4 text-muted">Cargando resumen…</p>}><ConversationsSummaryPane /></Suspense> : (
            <InboxGuideExample
              key={mobileExampleOpen ? 'mobile' : 'default'}
              onStart={(trigger, onEnd) => void startGuide('example', trigger, onEnd)}
              onShowSummary={() => setShowSummary(true)}
            />
          )
        ) : loadingDetail && !detail ? (
          <ChatLoadingSkeleton />
        ) : error && !detail ? (
          <WaEmptyPane heading="No se pudo cargar">
            <div className="inbox-empty-hint space-y-3">
              <h2 className="inbox-empty-heading">No se pudo cargar</h2>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (selectedId != null && selectedId > 0) void loadDetail(selectedId)
                }}
              >
                Reintentar
              </Button>
            </div>
          </WaEmptyPane>
        ) : detail ? (
          <>
            <WaMainHeader>
              <div className="inbox-chat-header-profile">
                <ProfileBlock
                  detail={detail}
                  segments={segments}
                  assignableSegments={assignableSegments}
                  canAssign={canAssign}
                  allowUnassign={allowBulkUnassign}
                  assignees={assignees}
                  assigneesLoading={assigneesLoading}
                  assignSaving={assignSaving}
                  leadStatusBusy={leadStatusBusy}
                  canSwitchLine={canSwitchLine}
                  lineSwitchBusy={openChatBusy}
                  onSwitchLine={() => void onSwitchLine()}
                  onAssigneeOpenChange={setAssigneePickerOpen}
                  onAssign={onAssign}
                  onLeadStatus={onLeadStatus}
                  onStartAttention={onStartAttention}
                  onAssociatePayment={openAssociatePaymentFromDetail}
                  paymentLinkLabel={detailPaymentLinkLabel}
                  oneCycle={detailOneCycle}
                  onResumeOne={() => void onResumeOne()}
                  resumingOne={resumingOne}
                  needsAssociatePayment={detailNeedsAssociatePayment}
                  needsStartAttention={detailNeedsStartAttention}
                  categoryOptions={categoryScope.options}
                  onSegmentsChanged={() => {
                    void loadList()
                    if (selectedId) void loadDetail(selectedId)
                  }}
                  onBack={() => navigate(`/conversations${filterQuerySuffix}`)}
                  onOpenContact={openCurrentContact}
                  actions={
                    <>
                      <Button variant={showInfo ? 'secondary' : 'ghost'} size="icon-sm" disabled={!activeDetail}
                        title="Ficha del contacto (Alt + I)" aria-label="Ficha del contacto" aria-expanded={showInfo}
                        onClick={toggleInfo}><PanelRight size={20} strokeWidth={1.75} /></Button>
                      <InboxGuideButton label="Ver guía del chat" onClick={(trigger) => void startGuide('chat', trigger)} />
                      <Button
                        type="button"
                        variant="secondary"
                        size="icon-sm"
                        title="Opciones del chat"
                        aria-label="Opciones del chat"
                        onClick={() =>
                          openChatActions(
                            chatActionsFromDetail(
                              detail,
                              detailHeading,
                              detail.ai_area_enabled,
                            ),
                          )
                        }
                      >
                        <EllipsisVertical size={20} strokeWidth={1.75} />
                      </Button>
                    </>
                  }
                />
              </div>
            </WaMainHeader>

            <InboxChatDropZone key={detail.conversation.id} composerRef={composerRef}>
              <div className="inbox-chat-body">
                <InboxMessageScroller
                  ref={scrollerRef}
                  conversationId={detail.conversation.id}
                  scrollToMessageId={resolvedHighlightMsgId}
                  onLoadOlder={() => void loadMessagePage('before')}
                  onLoadNewer={() => void loadMessagePage('after')}
                  onJumpToLatest={detail.has_newer_messages ? () => void loadDetail(detail.conversation.id) : undefined}
                >
                  {detail.has_older_messages ? (
                    <div className="flex justify-center py-2">
                      <button
                        type="button"
                        className="small-btn compact"
                        disabled={loadingMessagePage}
                        onClick={() => void loadMessagePage('before')}
                      >
                        {loadingMessagePage
                          ? 'Cargando…'
                          : 'Cargar mensajes anteriores'}
                      </button>
                    </div>
                  ) : null}
                  {timelineItems.length === 0 ? (
                    <p className="text-center text-sm text-muted">Sin mensajes aún.</p>
                  ) : (
                    timelineItems.map((item) => {
                      if (item.type === 'date') {
                        return <ChatTimelineDateMarker key={item.key} label={item.label} />
                      }
                      if (item.type === 'event') {
                        return (
                          <ChatTimelineEventMarker
                            key={item.key}
                            label={item.event.label}
                            action={item.event.action}
                            onAction={
                              item.event.action === 'view_scheduled'
                                ? () => setScheduledMessagesOpen(true)
                                : undefined
                            }
                          />
                        )
                      }
                      const message = messageById.get(item.messageId)
                      if (!message) return null
                      return (
                        <ChatMessageBubble
                          key={item.key}
                          message={message}
                          conversationId={detail.conversation.id}
                          highlightQuery={searchQuery}
                          isHighlighted={resolvedHighlightMsgId === message.id}
                          canInteract={detail.can_reply}
                          onAttachProof={canReportFromMessage ? attachProofFromImage : undefined}
                          onReportFromText={canReportFromMessage
                            ? text => openAssociatePaymentFromDetail(undefined, undefined, text) : undefined}
                          onReply={onMessageReply}
                          onCopy={onMessageCopy}
                          onReact={(msg, emoji) => void onMessageReact(msg, emoji)}
                          onRetry={(msg) => void onRetryMessage(msg)}
                        />
                      )
                    })
                  )}
                  {detail.has_newer_messages ? (
                    <div className="flex justify-center py-2">
                      <button type="button" className="small-btn compact" disabled={loadingMessagePage}
                        onClick={() => void loadMessagePage('after')}>
                        {loadingMessagePage ? 'Cargando…' : 'Cargar mensajes siguientes'}
                      </button>
                    </div>
                  ) : null}
                </InboxMessageScroller>
              </div>

              <WaMainFooter>
                <InboxComposeBar
                  ref={composerRef}
                  key={draftKey ?? detail.conversation.id}
                  replyText={replyText}
                  onReplyTextChange={setReplyDraft}
                  replyFile={replyFile}
                  onReplyFileChange={(attachment) => {
                    if (draftKey === activeDraftKey.current && selectedId === detail.conversation.id) {
                      setReplyFile(attachment)
                    }
                  }}
                  sendingReply={sendingReply}
                  schedulingReply={schedulingReply}
                  onSubmit={(e) => void onSendReply(e)}
                  onSchedule={(scheduledAt) => onScheduleMessage(scheduledAt)}
                  replyTo={replyToMessage}
                  onClearReplyTo={() => setReplyToMessage(null)}
                  windowOpen={detail.user_service_window_open}
                  serviceWindowEndsAt={detail.user_service_window_ends_at}
                  canReply={detail.can_reply && selectedId === detail.conversation.id}
                  replyBlockedReason={detail.reply_blocked_reason}
                  conversationId={detail.conversation.id}
                  typingAdvisorId={selectedId === detail.conversation.id ? user?.id : undefined}
                  canSendTemplate={canSendTemplate}
                  onOpenTemplate={() => setTemplateOpen(true)}
                  onSwitchToHuman={() => void onModeChange('human', detail.conversation.id)}
                  onFlowStarted={() => void loadDetail(detail.conversation.id)}
                  contactAttributes={contactAttributes && contactAttributes.conversationId === detail.conversation.id
                    ? contactAttributes.values
                    : undefined}
                  contactName={
                    formatContactName(
                      detail.contact?.name,
                      detail.contact?.last_name,
                    ) ||
                    String(detail.conversation.wa_profile_name ?? '').trim()
                  }
                  contactPhone={
                    detail.contact?.phone ||
                    (isContactPhone(detail.conversation.phone) ? detail.conversation.phone || '' : '')
                  }
                  contactEmail={detail.contact?.email || ''}
                  contactDni={detail.contact?.dni || ''}
                />
                <InboxScheduledMessagesDialog
                  open={scheduledMessagesOpen}
                  onOpenChange={setScheduledMessagesOpen}
                  conversationId={detail.conversation.id}
                  onCancelled={(messageId) => {
                    setDetail((prev) => {
                      if (!prev || prev.conversation.id !== detail.conversation.id) return prev
                      const next = {
                        ...prev,
                        messages: prev.messages.filter((m) => m.id !== messageId),
                      }
                      rememberDetail(next)
                      return next
                    })
                  }}
                />
              </WaMainFooter>
            </InboxChatDropZone>
          </>
        ) : null}
      </WaMainPane>

      {actionsContext ? (
        <InboxChatActionsDialog
          open={actionsOpen}
          onOpenChange={(open) => {
            setActionsOpen(open)
            if (!open && !assignContext?.returnToActions && !leadStatusContext?.returnToActions) {
              setActionsContext(null)
            }
          }}
          conversationId={actionsContext.conversationId}
          heading={actionsContext.heading}
          phone={actionsContext.phone}
          contactId={actionsContext.contactId}
          leadScore={actionsContext.leadScore}
          leadStatusLabel={actionsContext.leadStatusLabel}
          aiAreaEnabled={actionsContext.aiAreaEnabled}
          conversationStatus={actionsContext.conversationStatus}
          assignableSegments={list?.assignable_segments ?? []}
          category={detail?.conversation.line_program || 'general'}
          currentSegmentSlugs={
            detail?.contact?.segment_slugs ??
            list?.items.find((i) => i.id === actionsContext.conversationId)
              ?.contact_segment_slugs ??
            []
          }
          onLeadScore={onLeadScore}
          onMarkUnread={() => void onMarkUnread(actionsContext.conversationId)}
          onSetArchived={(archived) =>
            void onSetArchived(archived, actionsContext.conversationId)
          }
          archived={actionsContext.archived}
          lastUserMessageAt={actionsContext.lastUserMessageAt}
          onModeChange={onModeChange}
          canAssign={canAssign}
          onAssign={() => openAssignFromActions(actionsContext)}
          onOpenLeadStatus={() => openLeadStatusFromActions(actionsContext)}
          onOpenAssociatePayment={
            canonicalArea(user?.area ?? '') === 'educacion' &&
            Boolean(
              actionsContext.contactId &&
                (detail?.contact?.lead_cycle_id ||
                  actionsContext.leadStatusId ||
                  actionsContext.leadStatusLabel),
            ) &&
            !paymentBusy
              ? () => void openAssociatePaymentFromActions(actionsContext)
              : undefined
          }
          canOpenContact={canOpenListContact(actionsContext.contactId, actionsContext.phone)}
          onOpenContact={() =>
            openContactSheet({
              mode: actionsContext.contactId ? 'edit' : 'create',
              contactId: actionsContext.contactId,
              phone: actionsContext.phone,
              whatsappUserId: actionsContext.whatsappUserId,
              prefillName: actionsContext.waProfileName,
            })
          }
          onSegmentAdded={() => {
            void loadList()
            if (selectedId) void loadDetail(selectedId)
          }}
          onExport={() => {
            const convId = actionsContext.conversationId
            if (!convId) return
            void apiClient.download(`/api/conversations/${convId}/export`)
          }}
        />
      ) : null}

      <InboxContactSheet
        open={contactSheetOpen}
        onOpenChange={(open) => {
          setContactSheetOpen(open)
          if (!open) setContactSheetSaleMissing([])
        }}
        mode={contactSheetMode}
        contactId={contactSheetContactId}
        conversationId={selectedId}
        prefillPhone={contactSheetPhone}
        prefillUserId={contactSheetUserId}
        prefillUsername={detail?.conversation.whatsapp_user_id === contactSheetUserId ? detail.conversation.wa_username : null}
        prefillName={contactSheetPrefillName}
        category={
          detail ? detail.conversation.line_program || 'general' : null
        }
        saleMissingFields={contactSheetSaleMissing}
        onSaved={() => {
          void loadList()
          if (selectedId) void loadDetail(selectedId)
          const pending = pendingSaleStatus
          if (!pending) return
          setContactSheetSaleMissing([])
          void onLeadStatus(pending.statusId, {
            contactId: pending.contactId,
            category: pending.category,
            conversationId: pending.conversationId,
            skipContextClear: true,
          }).then((ok) => {
            if (ok) setPendingSaleStatus(null)
          })
        }}
      />

      {detail && selectedId && canSendTemplate ? (
        <InboxSendTemplateDialog
          open={templateOpen}
          onOpenChange={setTemplateOpen}
          conversationId={selectedId}
          onSent={() => {
            void loadDetail(selectedId)
            void loadList()
          }}
        />
      ) : null}

      {assignContext ? (
        <InboxAssignSheet
          open={Boolean(assignContext)}
          onOpenChange={(open) => {
            if (!open) {
              const fromActions = assignContext.returnToActions
              setAssignContext(null)
              if (reopeningActionsRef.current) {
                reopeningActionsRef.current = false
                return
              }
              if (fromActions) setActionsContext(null)
            }
          }}
          heading={assignContext.heading}
          phone={assignContext.phone}
          currentAssigneeId={assignContext.assignedUserId}
          allowUnassign={allowBulkUnassign}
          assignees={assignees}
          loading={assigneesLoading}
          busy={assignSaving}
          onSelect={(assignedUserId) =>
            onAssign(assignedUserId, assignContext.conversationId)
          }
          onBack={
            assignContext.returnToActions ? () => backToChatActions() : undefined
          }
        />
      ) : null}

      {leadStatusContext ? (
        <InboxLeadStatusSheet
          open={Boolean(leadStatusContext)}
          onOpenChange={(open) => {
            if (!open) {
              const fromActions = leadStatusContext.returnToActions
              setLeadStatusContext(null)
              if (reopeningActionsRef.current) {
                reopeningActionsRef.current = false
                return
              }
              if (fromActions) setActionsContext(null)
            }
          }}
          heading={leadStatusContext.heading}
          phone={leadStatusContext.phone}
          currentStatusId={leadStatusContext.leadStatusId}
          currentStatusLabel={leadStatusContext.leadStatusLabel}
          busy={leadStatusBusy}
          needsStartAttention={detailNeedsStartAttention}
          needsAssociatePayment={detailNeedsAssociatePayment}
          closedStatusLabel={
            detail?.contact?.lead_cycle_open === false
              ? detail.contact.lead_status?.label ??
                leadStatusContext.leadStatusLabel
              : null
          }
          onStartAttention={() =>
            onStartAttention({
              contactId: leadStatusContext.contactId,
              conversationId: leadStatusContext.conversationId,
            })
          }
          onAssociatePayment={openAssociatePaymentFromDetail}
          cycleOpen={detail?.contact?.lead_cycle_open === true}
          onSelect={onLeadStatus}
          onBack={
            leadStatusContext.returnToActions
              ? () => backToChatActions()
              : undefined
          }
        />
      ) : null}

      {paymentContext ? (
        <InboxAssociatePaymentDialog
          open={paymentOpen}
          onOpenChange={(open) => {
            setPaymentOpen(open)
            if (!open) setPaymentContext(null)
          }}
          cycleId={paymentContext.cycleId}
          contactId={paymentContext.contactId}
          contactLabel={paymentContext.contactLabel}
          proofMessageId={paymentContext.proofMessageId}
          proofUrl={paymentContext.proofUrl}
          referenceText={paymentContext.referenceText}
          onAssociated={() => {
            setDetailPaymentLinkLabel(null)
            if (selectedId) void loadDetail(selectedId)
            void loadList()
          }}
        />
      ) : null}

      <BulkContactActionsDialog
        open={bulkActionsOpen}
        onOpenChange={onBulkActionsOpenChange}
        selectedCount={selectedContactIds.size}
        segments={bulkSegmentOptions}
        attributeDefinitions={bulkAttrDefs}
        busy={bulkBusy}
        onApplySegment={applyBulkSegment}
        onApplyAttribute={applyBulkAttribute}
        assignees={canAssign ? assignees : undefined}
        assigneesLoading={canAssign ? assigneesLoading : false}
        allowUnassign={allowBulkUnassign}
        onApplyAssign={canAssign ? applyBulkAssign : undefined}
      />
      {confirmDialog}
      {linePickerDialog}
    </InboxWorkspace>
  )
}
