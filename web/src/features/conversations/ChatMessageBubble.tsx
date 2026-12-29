import { AudioLines, Download, Eye, FileText, Image as ImageIcon, Megaphone, Paperclip, Receipt, Sparkles, Sticker, UserRound, Video } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { apiClient } from '../../shared/api/api-client'
import { notify } from '../../shared/notify'
import { renderWhatsAppText } from '../../shared/whatsappFormat'
import { cn } from '../../lib/utils'
import type { CampaignMessagePreviewData } from '../campaigns/CampaignMessagePreview'
import { ChatCampaignPreview } from './ChatCampaignPreview'
import { ChatDeliveryStatus } from './ChatDeliveryStatus'
import { ChatMessageBubbleMenu } from './ChatMessageBubbleMenu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/shadcn/tooltip'
import { ChatAudioPlayer } from './ChatAudioPlayer'
import { ChatImageLightbox } from './ChatImageLightbox'

const ChatPdfPreview = lazy(() =>
  import('./ChatPdfPreview').then((m) => ({ default: m.ChatPdfPreview })),
)
const ChatPdfLightbox = lazy(() =>
  import('./ChatPdfLightbox').then((m) => ({ default: m.ChatPdfLightbox })),
)

// La fecha ya está en el separador diario del hilo. Ambos usan la hora de Lima.
const messageTime = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hour12: false,
})
const messageDate = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', dateStyle: 'medium', timeStyle: 'medium',
})

export type ChatMessage = {
  id: number
  direction: string
  body_text: string | null
  message_type: string
  created_at: string
  is_ai: boolean
  has_downloadable_media: boolean
  reaction?: { emoji: string; direction: 'inbound' | 'outbound' } | null
  reply_to?: { message_id: number; preview: string; outbound: boolean } | null
  delivery?: {
    status: 'scheduled' | 'pending' | 'sent' | 'delivered' | 'read' | 'failed'
    label: string
    retryable?: boolean
  } | null
  scheduled_at?: string | null
  sender_label?: string | null
  media_preview?: { url: string; mime?: string | null } | null
  campaign_preview?: CampaignMessagePreviewData | null
  campaign_id?: number | null
  interactive_buttons?: { id: string; title: string }[]
}

/** Quita la línea legacy `[Opción] [Opción]` cuando ya se renderizan botones. */
function bodyWithoutBracketButtons(
  body: string,
  buttons: { title: string }[],
): string {
  const suffix = buttons.map((b) => `[${b.title}]`).join(' ')
  if (!suffix) return body
  const trimmed = body.trimEnd()
  if (!trimmed.endsWith(suffix)) return body
  return trimmed.slice(0, -suffix.length).replace(/\n+$/, '')
}

function mediaIcon(type: string) {
  if (type === 'image') return ImageIcon
  if (type === 'video') return Video
  if (type === 'audio' || type === 'voice') return AudioLines
  if (type === 'document') return FileText
  if (type === 'sticker') return Sticker
  if (type === 'campaign') return Megaphone
  return Paperclip
}

function mediaLabel(type: string): string {
  if (type === 'image') return 'Imagen'
  if (type === 'video') return 'Video'
  if (type === 'audio') return 'Audio'
  if (type === 'voice') return 'Nota de voz'
  if (type === 'document') return 'Documento'
  if (type === 'sticker') return 'Sticker'
  if (type === 'campaign') return 'Campaña'
  return type
}

function isMediaType(type: string): boolean {
  return ['image', 'video', 'audio', 'voice', 'document', 'sticker'].includes(type)
}

function resolveMediaUrl(url: string): string {
  const u = url.trim()
  if (/^https?:\/\//i.test(u)) return u
  return u.startsWith('/') ? u : `/${u}`
}

function isPdfDocument(mime: string | null | undefined, url: string): boolean {
  if (mime?.toLowerCase().includes('pdf')) return true
  return /\.pdf(?:$|[?#])/i.test(url)
}

function downloadError(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { message?: unknown }
    if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message
    if (Array.isArray(parsed.message)) return parsed.message.map(String).join(', ')
  } catch {
    /* el API a veces responde texto plano */
  }
  return raw
}

function messageAuthorLabel(message: ChatMessage): string | null {
  if (message.direction !== 'outbound') return null
  const label = message.sender_label?.trim()
  return label || null
}

function formatScheduledForLabel(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Programado'
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(date)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date())
  const tomorrowDate = new Date()
  tomorrowDate.setDate(tomorrowDate.getDate() + 1)
  const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(tomorrowDate)
  const time = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
  if (dayKey === today) return `Programado para hoy a la(s) ${time}`
  if (dayKey === tomorrow) return `Programado para mañana a la(s) ${time}`
  const day = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    day: 'numeric',
    month: 'long',
  }).format(date)
  return `Programado para el ${day} a la(s) ${time}`
}

function MediaHoverActions({
  viewLabel,
  onView,
  canDownload,
  downloadHref,
  onDownload,
  onAttachProof,
}: {
  viewLabel: string
  onView: () => void
  canDownload: boolean
  downloadHref: string
  onDownload: (event: { preventDefault: () => void }) => void
  onAttachProof?: () => void
}) {
  return (
    <div className="chat-image-actions">
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="chat-image-action" aria-label={viewLabel} onClick={onView}>
            <Eye size={18} />
          </button>
        </TooltipTrigger>
        <TooltipContent>{viewLabel}</TooltipContent>
      </Tooltip>
      {onAttachProof ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="chat-image-action"
              aria-label="Reportar pago"
              onClick={onAttachProof}
            >
              <Receipt size={18} />
            </button>
          </TooltipTrigger>
          <TooltipContent>Reportar pago</TooltipContent>
        </Tooltip>
      ) : null}
      {canDownload ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <a
              className="chat-image-action"
              href={downloadHref}
              aria-label="Descargar"
              onClick={onDownload}
            >
              <Download size={18} />
            </a>
          </TooltipTrigger>
          <TooltipContent>Descargar</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  )
}

type ChatMessageBubbleProps = {
  message: ChatMessage
  conversationId: number
  highlightQuery?: string
  isHighlighted?: boolean
  canInteract?: boolean
  /** Solo etapas Promesa de compra / Pago reportado: adjuntar URL de la imagen a Caja. */
  onAttachProof?: (message: ChatMessage, mediaUrl: string) => void
  onReportFromText?: (text: string) => void
  onReply?: (message: ChatMessage) => void
  onCopy?: (message: ChatMessage) => void
  onReact?: (message: ChatMessage, emoji: string) => void
  onRetry?: (message: ChatMessage) => void
}

export function ChatMessageBubble({
  message,
  conversationId,
  highlightQuery = '',
  isHighlighted = false,
  canInteract = false,
  onAttachProof,
  onReportFromText,
  onReply,
  onCopy,
  onReact,
  onRetry,
}: ChatMessageBubbleProps) {
  const [imageOpen, setImageOpen] = useState(false)
  const [pdfOpen, setPdfOpen] = useState(false)
  const sentAt = new Date(message.created_at)
  const outbound = message.direction === 'outbound'
  const mt = message.message_type.toLowerCase()
  const mediaUrl = message.media_preview?.url
    ? resolveMediaUrl(message.media_preview.url)
    : ''
  const mime = message.media_preview?.mime ?? ''
  const isPdf = isPdfDocument(mime, mediaUrl)
  const downloadHref = `/api/conversations/${conversationId}/messages/${message.id}/download`
  const canDownload = message.has_downloadable_media

  async function downloadMedia() {
    const result = await apiClient.download(downloadHref)
    if (!result.ok) notify.error(downloadError(result.error))
  }

  function onDownloadClick(event: { preventDefault: () => void }) {
    event.preventDefault()
    void downloadMedia()
  }
  const MediaIcon = mediaIcon(mt)
  const showTypeRow =
    isMediaType(mt) || (mt === 'campaign' && !message.campaign_preview)
  const campPreview = message.campaign_preview
  const interactiveButtons = message.interactive_buttons || []
  const hasInteractiveButtons = interactiveButtons.length > 0
  const displayBody = hasInteractiveButtons
    ? bodyWithoutBracketButtons(message.body_text || '', interactiveButtons)
    : message.body_text || ''
  const authorLabel = messageAuthorLabel(message)
  const copyText = displayBody.trim() || message.body_text?.trim() || ''
  const showMenu = Boolean(canInteract && (onReply || onCopy || onReact))

  const bubble = (
    <div
      id={`chat-msg-${message.id}`}
      className={cn(
        'chat-bubble',
        outbound ? 'chat-bubble--out' : 'chat-bubble--in',
        outbound && message.is_ai && 'chat-bubble--ai',
        isHighlighted && 'chat-bubble--search-hit',
        message.reaction?.emoji && 'chat-bubble--has-reaction',
      )}
    >
      {authorLabel ? (
        <span className="chat-bubble__author-tag" title={`Enviado por ${authorLabel}`}>
          {authorLabel === 'IA' ? <Sparkles size={14} /> : null}
          {authorLabel}
        </span>
      ) : null}

      {message.reply_to ? (
        <div
          className={cn(
            'chat-bubble__reply-to',
            message.reply_to.outbound
              ? 'chat-bubble__reply-to--ref-out'
              : 'chat-bubble__reply-to--ref-in',
          )}
        >
          <span className="chat-bubble__reply-to-name">
            {message.reply_to.outbound ? 'Tú' : 'Cliente'}
          </span>
          <span className="chat-bubble__reply-to-preview">{message.reply_to.preview}</span>
        </div>
      ) : null}

      {showTypeRow ? (
        <div className="chat-bubble__type" title={mediaLabel(mt) || mt}>
          <span className="chat-msg-type-icon" aria-hidden="true">
            <MediaIcon size={16} />
          </span>
          <span className="chat-msg-type-label">{mediaLabel(mt) || mt}</span>
        </div>
      ) : null}

      {campPreview ? (
        <ChatCampaignPreview preview={campPreview} campaignId={message.campaign_id} />
      ) : null}

      {!campPreview && hasInteractiveButtons ? (
        <div className="chat-campaign-preview">
          {displayBody.trim() ? (
            <div className="chat-campaign-preview__body">
              {renderWhatsAppText(displayBody, highlightQuery)}
            </div>
          ) : null}
          <div className="chat-campaign-preview__buttons">
            {interactiveButtons.map((btn) => (
              <div
                key={btn.id || btn.title}
                className="chat-campaign-preview__button"
              >
                <span className="chat-campaign-preview__button-text">
                  {btn.title}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {mediaUrl && mt === 'image' ? (
        <div className="chat-bubble__media chat-image-frame">
          <img
            className="chat-msg-media chat-msg-media--img"
            src={mediaUrl}
            alt=""
            loading="lazy"
            decoding="async"
            style={{ cursor: 'zoom-in' }}
            onClick={() => setImageOpen(true)}
          />
          <MediaHoverActions
            viewLabel="Ver imagen"
            onView={() => setImageOpen(true)}
            canDownload={canDownload}
            downloadHref={downloadHref}
            onDownload={onDownloadClick}
            onAttachProof={
              onAttachProof
                ? () => onAttachProof(message, mediaUrl)
                : undefined
            }
          />
          <ChatImageLightbox
            open={imageOpen}
            src={mediaUrl}
            onOpenChange={setImageOpen}
            onReportPayment={onAttachProof ? () => onAttachProof(message, mediaUrl) : undefined}
          />
        </div>
      ) : null}

      {mediaUrl && mt === 'sticker' ? (
        <div className="chat-bubble__media">
          <img
            className="chat-msg-media chat-msg-media--img"
            src={mediaUrl}
            alt=""
            loading="lazy"
            decoding="async"
          />
        </div>
      ) : null}

      {mediaUrl && mt === 'video' ? (
        <div className="chat-bubble__media">
          <video
            className="chat-msg-media chat-msg-media--video"
            controls
            playsInline
            preload="none"
            src={mediaUrl}
          />
          {canDownload ? (
            <a className="chat-msg-download-link" href={downloadHref} onClick={onDownloadClick}>
              Descargar
            </a>
          ) : null}
        </div>
      ) : null}

      {mediaUrl && (mt === 'audio' || mt === 'voice') ? (
        <div className="chat-bubble__media">
          <ChatAudioPlayer
            src={mediaUrl}
            canDownload={canDownload}
            downloadHref={downloadHref}
            onDownload={onDownloadClick}
          />
        </div>
      ) : null}

      {mediaUrl && mt === 'document' && isPdf ? (
        <div className="chat-bubble__media chat-image-frame">
          <Suspense fallback={<p className="muted">Cargando vista previa…</p>}>
            <ChatPdfPreview downloadUrl={downloadHref} />
          </Suspense>
          <MediaHoverActions
            viewLabel="Ver PDF"
            onView={() => setPdfOpen(true)}
            canDownload={canDownload}
            downloadHref={downloadHref}
            onDownload={onDownloadClick}
          />
          {pdfOpen ? (
            <Suspense fallback={null}>
              <ChatPdfLightbox
                open={pdfOpen}
                downloadUrl={downloadHref}
                onOpenChange={setPdfOpen}
              />
            </Suspense>
          ) : null}
        </div>
      ) : null}

      {mediaUrl && mt === 'document' && !isPdf ? (
        <div className="chat-bubble__media chat-bubble__media--doc">
          {canDownload ? (
            <a className="chat-msg-download-link" href={downloadHref} onClick={onDownloadClick}>
              Descargar
            </a>
          ) : null}
          <a
            className="chat-msg-doc-link"
            href={mediaUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Abrir
          </a>
        </div>
      ) : null}

      {isMediaType(mt) && !mediaUrl ? (
        <p className="chat-msg-fallback">
          {outbound
            ? 'Adjunto enviado (vista previa no disponible).'
            : 'No se pudo cargar la vista previa del archivo.'}
          {canDownload ? (
            <>
              {' '}
              <a className="chat-msg-download-link" href={downloadHref} onClick={onDownloadClick}>
                Descargar
              </a>
            </>
          ) : null}
        </p>
      ) : null}

      {!campPreview && !hasInteractiveButtons && message.body_text?.trim() ? (
        <div className="chat-bubble__text">
          {renderWhatsAppText(message.body_text, highlightQuery)}
        </div>
      ) : null}

      <div className="chat-bubble__meta">
        {onReportFromText && message.direction === 'inbound' && mt === 'text' && copyText && (
          <button type="button" aria-label="Ver mensaje junto al formulario de pago" title="Reportar pago con este mensaje a la vista"
            className="inline-flex size-6 items-center justify-center rounded-md border border-line bg-surface text-accent hover:bg-accent-soft"
            onClick={() => onReportFromText(copyText)}>
            <UserRound size={16} />
          </button>
        )}
        <time dateTime={message.created_at} title={messageDate.format(sentAt)}>{messageTime.format(sentAt)}</time>
        {outbound && message.delivery ? (
          <ChatDeliveryStatus
            delivery={message.delivery}
            onRetry={
              message.delivery.status === 'failed' &&
              message.delivery.retryable !== false &&
              onRetry
                ? () => onRetry(message)
                : undefined
            }
          />
        ) : null}
      </div>

      {message.reaction?.emoji ? (
        <span
          className={cn(
            'chat-bubble__reaction',
            outbound ? 'chat-bubble__reaction--out' : 'chat-bubble__reaction--in',
          )}
          title={
            message.reaction.direction === 'outbound'
              ? 'Tu reacción'
              : 'Reacción del cliente'
          }
        >
          {message.reaction.emoji}
        </span>
      ) : null}
    </div>
  )

  const scheduledLabel =
    outbound &&
    message.delivery?.status === 'scheduled' &&
    message.scheduled_at
      ? formatScheduledForLabel(message.scheduled_at)
      : null

  return (
    <>
      {scheduledLabel ? (
        <p className="chat-bubble__scheduled">{scheduledLabel}</p>
      ) : null}
      <ChatMessageBubbleMenu
        outbound={outbound}
        canInteract={showMenu && message.delivery?.status !== 'scheduled'}
        hasCopyText={Boolean(copyText)}
        onReply={() => onReply?.(message)}
        onCopy={() => onCopy?.(message)}
        onReact={(emoji) => onReact?.(message, emoji)}
      >
        {bubble}
      </ChatMessageBubbleMenu>
    </>
  )
}
