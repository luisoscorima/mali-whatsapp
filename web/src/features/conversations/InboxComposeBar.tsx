import {
  AudioLines, Bold, ChevronDown, ClockPlus, FileText, Image as ImageIcon, Italic, LoaderCircle, Mic,
  Paperclip, SendHorizontal, Smile, Square, Trash2, Video, X, Zap,
} from 'lucide-react'
import { useEffect, useId, useImperativeHandle, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { insertAtSelection, selectionHasMarker, wrapSelection } from '@/shared/textSelection'

type ComposeSurface = 'compose' | 'recording' | 'preview' | 'blocked'

const COMPOSE_FADE_OUT_MS = 120

/** Solo retrasa el unmount al salir de grabación/preview (fade-out de opacidad). */
function useComposeSurface(next: ComposeSurface) {
  const [surface, setSurface] = useState(next)
  const [fadingOut, setFadingOut] = useState(false)

  useEffect(() => {
    if (next === surface) return
    const leavingVoice = surface === 'recording' || surface === 'preview'
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!leavingVoice || reduceMotion) {
      setSurface(next)
      setFadingOut(false)
      return
    }
    setFadingOut(true)
    const id = window.setTimeout(() => {
      setSurface(next)
      setFadingOut(false)
    }, COMPOSE_FADE_OUT_MS)
    return () => window.clearTimeout(id)
  }, [next, surface])

  return { surface, fadingOut }
}
import { apiClient } from '../../shared/api'
import { notify } from '@/shared/notify'
import { Button } from '@/shared/ui/shadcn/button'
import { Toggle } from '@/shared/ui/shadcn/toggle'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/ui/shadcn/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/shadcn/popover'
import { useConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { InboxAttachment, InboxVoiceAttachment, type InboxReplyAttachment } from './InboxAttachment'
import { InboxAdvisorNotesPopover } from './InboxAdvisorNotesPopover'
import { InboxScheduleMessageDialog } from './InboxScheduleMessageDialog'
import { resolveNotePlaceholders, useAdvisorNotes } from './advisorNotes'
import { useInboxTyping } from './useInboxTyping'
import { useVoiceRecorder } from './useVoiceRecorder'
import { cn } from '@/lib/utils'

const COMMON_EMOJIS = [
  '😀', '😁', '😂', '😊', '😍', '😘', '🙂', '😉', '😎', '🤔',
  '👍', '👏', '🙏', '❤️', '🔥', '✅', '⭐', '🎉', '💬', '📎',
]

const MB = 1024 * 1024
const MAX_ATTACHMENT_INPUT_BYTES = 50 * MB
const ATTACH_OPTIONS = [
  {
    key: 'image',
    icon: ImageIcon,
    label: 'Imagen (JPEG/PNG)',
    accept: 'image/jpeg,image/png',
    mimes: ['image/jpeg', 'image/jpg', 'image/png'],
    maxBytes: 5 * MB,
  },
  {
    key: 'video',
    icon: Video,
    label: 'Video (MP4)',
    accept: 'video/mp4',
    mimes: ['video/mp4'],
    maxBytes: 16 * MB,
  },
  {
    key: 'audio',
    icon: AudioLines,
    label: 'Audio',
    accept: 'audio/mpeg,audio/mp3,audio/ogg,audio/aac,audio/mp4,audio/x-m4a,audio/m4a',
    mimes: ['audio/mpeg', 'audio/mp3', 'audio/ogg', 'application/ogg', 'audio/aac', 'audio/mp4', 'audio/x-m4a', 'audio/m4a'],
    maxBytes: 16 * MB,
  },
  {
    key: 'pdf',
    icon: FileText,
    label: 'PDF',
    accept: 'application/pdf',
    mimes: ['application/pdf'],
    maxBytes: 25 * MB,
  },
] as const

function guessAttachMime(filename: string): string | null {
  const name = filename.toLowerCase()
  if (/\.jpe?g$/.test(name)) return 'image/jpeg'
  if (/\.png$/.test(name)) return 'image/png'
  if (/\.mp4$/.test(name)) return 'video/mp4'
  if (/\.mp3$/.test(name)) return 'audio/mpeg'
  if (/\.ogg$/.test(name)) return 'audio/ogg'
  if (/\.aac$/.test(name)) return 'audio/aac'
  if (/\.m4a$/.test(name)) return 'audio/mp4'
  if (/\.pdf$/.test(name)) return 'application/pdf'
  return null
}

/** Alinea el MIME con la extensión cuando el navegador manda octet-stream. */
function normalizeAttachFile(file: File): File {
  const mime = file.type.toLowerCase().split(';')[0].trim()
  if (mime && mime !== 'application/octet-stream') return file
  const guessed = guessAttachMime(file.name)
  if (!guessed) return file
  return new File([file], file.name, { type: guessed, lastModified: file.lastModified })
}

function attachOption(file: File) {
  const mime = file.type.toLowerCase().split(';')[0].trim()
  return ATTACH_OPTIONS.find((item) => (item.mimes as readonly string[]).includes(mime))
}

function validateAttachFile(file: File): string | null {
  if (!attachOption(file)) {
    return 'Tipo de archivo no permitido. Usa JPEG/PNG, MP4, audio (MP3/OGG/AAC/M4A) o PDF.'
  }
  if (!file.size) return 'El archivo está vacío.'
  if (file.size > MAX_ATTACHMENT_INPUT_BYTES) {
    return 'El archivo supera los 50 MB admitidos para la compresión.'
  }
  return null
}

export type ReplyToMessage = {
  id: number
  preview: string
  outbound: boolean
}

export type ReplyBlockedReason = '24h' | 'bot_mode' | null

type FlowOption = {
  id: number
  name: string
  status: string
  trigger_payload: string
}

function normalizeNoteSearch(text: string) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

export type InboxComposeBarHandle = {
  canAttachFiles: boolean
  attachFiles: (files: readonly File[]) => void
}

type InboxComposeBarProps = {
  ref?: Ref<InboxComposeBarHandle>
  replyText: string
  onReplyTextChange: (value: string) => void
  replyFile: InboxReplyAttachment | null
  onReplyFileChange: (attachment: InboxReplyAttachment | null) => void
  sendingReply: boolean
  onSubmit: (e: FormEvent) => void
  replyTo?: ReplyToMessage | null
  onClearReplyTo?: () => void
  windowOpen: boolean
  canReply: boolean
  replyBlockedReason?: ReplyBlockedReason
  conversationId: number
  typingAdvisorId?: number
  canSendTemplate: boolean
  onOpenTemplate: () => void
  onSwitchToHuman?: () => void | Promise<void>
  onFlowStarted?: () => void
  contactAttributes?: Record<string, string>
  contactName?: string
  contactPhone?: string
  contactEmail?: string
  contactDni?: string
  notesTrigger?: ReactNode
  schedulingReply?: boolean
  serviceWindowEndsAt?: string | null
  /** true = programado OK (cerrar diálogo); false = falló (mantener abierto). */
  onSchedule?: (scheduledAtIso: string) => boolean | Promise<boolean>
}

export function InboxComposeBar({
  ref,
  replyText,
  onReplyTextChange,
  replyFile,
  onReplyFileChange,
  sendingReply,
  onSubmit,
  replyTo,
  onClearReplyTo,
  windowOpen,
  canReply,
  replyBlockedReason = null,
  conversationId,
  typingAdvisorId,
  canSendTemplate,
  onOpenTemplate,
  onSwitchToHuman,
  onFlowStarted,
  contactAttributes = {},
  contactName = '',
  contactPhone = '',
  contactEmail = '',
  contactDni = '',
  schedulingReply = false,
  serviceWindowEndsAt = null,
  onSchedule,
}: InboxComposeBarProps) {
  const { confirm, confirmDialog } = useConfirmDialog()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const quickRepliesRef = useRef<HTMLDivElement>(null)
  const primaryActionRef = useRef<HTMLButtonElement>(null)
  const scheduleTriggerRef = useRef<HTMLButtonElement>(null)
  const cancelRecordingRef = useRef<HTMLButtonElement>(null)
  const stopRecordingRef = useRef<HTMLButtonElement>(null)
  const wasRecording = useRef(false)
  const sendAfterRecordRef = useRef(false)
  const [fileAccept, setFileAccept] = useState<string>(ATTACH_OPTIONS[0].accept)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [flows, setFlows] = useState<FlowOption[]>([])
  const [flowBusy, setFlowBusy] = useState(false)
  const { notes, loading: notesLoading, loadNotes } = useAdvisorNotes()
  const voice = useVoiceRecorder(canReply, (file) => onReplyFileChange({ file, voiceNote: true }))
  const recording = voice.status !== 'idle'
  const hasOutgoing = Boolean(replyText.trim() || replyFile)
  const attachmentOption = replyFile ? attachOption(replyFile.file) : undefined
  const compressOnSend = replyFile && attachmentOption && (
    attachmentOption.key === 'image' ||
    attachmentOption.key === 'video' ||
    replyFile.file.size > attachmentOption.maxBytes
  )
  const showSend = hasOutgoing || sendingReply || schedulingReply || recording
  const primaryLabel = sendingReply || schedulingReply || voice.status === 'finishing' ? 'Enviando'
    : recording ? 'Enviar nota de voz'
      : !hasOutgoing ? 'Grabar audio'
        : replyFile?.voiceNote ? 'Enviar nota de voz' : 'Enviar mensaje'
  const { names: typingNames, signalTyping, stopTyping } = useInboxTyping(
    conversationId > 0 ? conversationId : null,
    typingAdvisorId,
  )
  const [slash, setSlash] = useState<{ start: number; end: number; query: string } | null>(null)
  const [activeNote, setActiveNote] = useState(0)
  const [boldOn, setBoldOn] = useState(false)
  const [italicOn, setItalicOn] = useState(false)
  const notesListId = useId()
  const showNotes = canReply && slash != null

  function attachFiles(files: readonly File[]) {
    if (!files.length) return
    if (!canReply || recording) {
      notify.error(recording
        ? 'Detén la grabación para adjuntar un archivo.'
        : 'No puedes adjuntar archivos en este chat ahora.')
      return
    }
    if (files.length === 1) {
      const file = normalizeAttachFile(files[0])
      const error = validateAttachFile(file)
      if (error) notify.error(error)
      else onReplyFileChange({ file })
      return
    }
    for (const candidate of files) {
      const file = normalizeAttachFile(candidate)
      if (validateAttachFile(file)) continue
      onReplyFileChange({ file })
      notify.info(`Solo se adjuntó ${file.name}. Se admite un archivo por mensaje.`)
      return
    }
    notify.error('Ninguno de los archivos cumple los requisitos de tipo y tamaño.')
  }

  useImperativeHandle(ref, () => ({ canAttachFiles: canReply && !recording, attachFiles }))

  function syncFormatToggles(el: HTMLTextAreaElement | null = textareaRef.current) {
    if (!el) {
      setBoldOn(false)
      setItalicOn(false)
      return
    }
    setBoldOn(selectionHasMarker(el, '*', el.value))
    setItalicOn(selectionHasMarker(el, '_', el.value))
  }

  function resolveText(text: string) {
    return resolveNotePlaceholders(text, contactAttributes, {
      name: contactName, phone: contactPhone, email: contactEmail, dni: contactDni,
    })
  }

  const quickReplies = slash == null ? [] : (() => {
    const terms = normalizeNoteSearch(slash.query).trim().split(/\s+/).filter(Boolean)
    return notes.map((note) => ({ ...note, preview: resolveText(note.body).text }))
      .filter((note) => {
        const text = normalizeNoteSearch(`${note.title} ${note.body} ${note.preview}`)
        return note.preview.trim() && terms.every((term) => text.includes(term))
      })
      .slice(0, 8)
  })()
  const selectedNote = quickReplies[Math.min(activeNote, quickReplies.length - 1)]

  useEffect(() => {
    if (showNotes) void loadNotes()
  }, [showNotes, loadNotes])

  useEffect(() => {
    if (voice.status === 'requesting') cancelRecordingRef.current?.focus()
    if (voice.status === 'recording') stopRecordingRef.current?.focus()
    if (voice.status === 'finishing') primaryActionRef.current?.focus()
    if (voice.status === 'idle' && wasRecording.current) primaryActionRef.current?.focus()
    wasRecording.current = voice.status !== 'idle'
  }, [voice.status])

  useEffect(() => {
    if (!sendAfterRecordRef.current || recording || !replyFile?.voiceNote) return
    sendAfterRecordRef.current = false
    primaryActionRef.current?.form?.requestSubmit()
  }, [recording, replyFile])

  useEffect(() => {
    if (voice.error) sendAfterRecordRef.current = false
  }, [voice.error])

  useEffect(() => {
    if (showNotes) {
      quickRepliesRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
    }
  }, [showNotes, selectedNote?.id])

  function updateQuickReplies(textarea: HTMLTextAreaElement) {
    const { value, selectionStart, selectionEnd } = textarea
    const beforeCaret = value.slice(0, selectionStart)
    // Solo `/comando` (sin espacio tras la barra). Evita «sí / no».
    const match =
      selectionStart === selectionEnd
        ? /(?:^|\s)\/([^\s/\n]*)$/.exec(beforeCaret)
        : null
    if (!match) {
      setSlash(null)
      return
    }
    const query = match[1]
    const start = selectionStart - query.length - 1
    const suffix = /^[^\s/]*/.exec(value.slice(selectionStart))?.[0] ?? ''
    const end = selectionStart + suffix.length
    if (slash?.start === start && slash.end === end && slash.query === query) return
    setActiveNote(0)
    setSlash({ start, end, query })
  }

  function insertQuickReply(body: string, replaceCommand = true): boolean {
    const { text, missing } = resolveText(body)
    if (missing.length) {
      notify.error(`Faltan datos del contacto para insertar la nota: ${missing.join(', ')}.`)
      return false
    }
    insertAtSelection(textareaRef.current, text, replyText, onReplyTextChange, replaceCommand ? slash : null)
    setSlash(null)
    return true
  }

  useEffect(() => {
    if (!windowOpen) return
    apiClient.get<FlowOption[]>('/api/flows').then((res) => {
      if (res.ok) setFlows(res.data.filter((f) => f.status === 'active'))
    })
  }, [windowOpen, conversationId])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    /* Altura base = h-8 (32). Partir de 32 (no de 0) evita que scrollHeight
       infle la barra y cambie al ir a grabar / preview / enviar. */
    const minPx = 32
    const maxPx = 160
    if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')) {
      el.style.height = ''
      return
    }
    el.style.height = `${minPx}px`
    const next = Math.min(Math.max(el.scrollHeight, minPx), maxPx)
    el.style.height = `${next}px`
  }, [replyText, canReply])

  function pickAttachment(accept: string) {
    setFileAccept(accept)
    requestAnimationFrame(() => fileInputRef.current?.click())
  }

  function insertEmoji(emoji: string) {
    insertAtSelection(textareaRef.current, emoji, replyText, onReplyTextChange)
    setEmojiOpen(false)
  }

  function applyFormat(marker: string) {
    wrapSelection(textareaRef.current, marker, replyText, (value) => {
      onReplyTextChange(value)
      requestAnimationFrame(() => syncFormatToggles())
    })
  }

  async function startFlow(flowId: number, flowName: string) {
    const ok = await confirm({
      title: 'Iniciar flujo',
      description: `Se iniciará el flujo «${flowName}» en este chat. El cliente recibirá el mensaje del flujo de inmediato.`,
      confirmLabel: 'Iniciar flujo',
    })
    if (!ok) return

    setFlowBusy(true)
    const result = await apiClient.post<{ flow_id: number; flow_name: string }>(
      `/api/conversations/${conversationId}/start-flow`,
      { flow_id: flowId },
    )
    setFlowBusy(false)
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    notify.success(`Flujo «${result.data.flow_name}» iniciado`)
    onFlowStarted?.()
  }

  function onTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return
    if (showNotes) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setSlash(null)
        return
      }
      if (quickReplies.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        const offset = event.key === 'ArrowDown' ? 1 : -1
        const index = Math.min(activeNote, quickReplies.length - 1)
        setActiveNote((index + offset + quickReplies.length) % quickReplies.length)
        return
      }
      if (event.key === 'Enter' && !event.shiftKey && selectedNote) {
        event.preventDefault()
        insertQuickReply(selectedNote.body)
        return
      }
      // Sin coincidencia: cerrar el buscador y dejar que Enter envíe el mensaje.
      if (event.key === 'Enter' && !event.shiftKey) setSlash(null)
    }
    if (event.key !== 'Enter') return
    if (event.shiftKey) return
    event.preventDefault()
    if (sendingReply || schedulingReply || !canReply || !hasOutgoing) return
    const form = event.currentTarget.form
    if (form) form.requestSubmit()
  }

  const blockedByBot = !canReply && replyBlockedReason === 'bot_mode'
  const blockedByWindow = !canReply && !blockedByBot
  const hasSecondary = canReply && (windowOpen ? flows.length > 0 : canSendTemplate)
  const targetSurface: ComposeSurface = !canReply
    ? 'blocked'
    : replyFile?.voiceNote
      ? 'preview'
      : recording
        ? 'recording'
        : 'compose'
  const { surface, fadingOut } = useComposeSurface(targetSurface)
  const voicePreviewFileRef = useRef<File | null>(null)
  if (replyFile?.voiceNote) voicePreviewFileRef.current = replyFile.file
  const voicePreviewFile = replyFile?.voiceNote
    ? replyFile.file
    : surface === 'preview'
      ? voicePreviewFileRef.current
      : null
  const primaryIconState = sendingReply || voice.status === 'finishing'
    ? 'busy'
    : showSend
      ? 'send'
      : 'mic'

  return (
    <>
      <form
        onSubmit={(e) => {
          if (!canReply || recording || schedulingReply || !hasOutgoing) {
            e.preventDefault()
            return
          }
          setSlash(null)
          stopTyping()
          onSubmit(e)
        }}
        onKeyDown={(event) => {
          if (!recording || event.key !== 'Escape') return
          event.preventDefault()
          voice.cancel()
        }}
        className="inbox-compose-stack inbox-compose-stack--with-emoji"
      >
        <div role="status" className={typingNames.length ? 'px-1 text-xs text-muted' : 'sr-only'}>
          {typingNames.length > 0 &&
            `${typingNames.join(', ')} ${typingNames.length === 1 ? 'está escribiendo…' : 'están escribiendo…'}`}
        </div>
        {replyTo && canReply ? (
          <div className="inbox-compose-reply-to">
            <div className="inbox-compose-reply-to__body">
              <span className="inbox-compose-reply-to__label">
                Respondiendo a {replyTo.outbound ? 'ti' : 'cliente'}
              </span>
              <span className="inbox-compose-reply-to__text">{replyTo.preview}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Cancelar respuesta"
              title="Cancelar respuesta"
              onClick={() => onClearReplyTo?.()}
            >
              <X size={18} />
            </Button>
          </div>
        ) : null}
        {replyFile && canReply && !replyFile.voiceNote ? (
          <InboxAttachment
            filename={replyFile.file.name}
            compressOnSend={Boolean(compressOnSend)}
            onRemove={() => onReplyFileChange(null)}
          />
        ) : null}
        {voice.error && canReply && !hasOutgoing && (
          <p role="alert" className="px-1 text-xs text-bad">{voice.error}</p>
        )}

        {!canReply ? (
          <div className="flex flex-col gap-2 px-1 pb-1" data-inbox-guide="chat-blocked">
            <p className="text-xs text-muted">
              {blockedByBot
                ? 'Este chat está en modo Bot. Pásalo a Asesor para escribir libremente.'
                : windowOpen
                  ? 'No puedes escribir libremente ahora; inicia un flujo o envía una plantilla.'
                  : canSendTemplate
                    ? 'Ventana de 24 h cerrada; envía una plantilla para reabrir la conversación.'
                    : 'Ventana de 24 h cerrada; no tienes permiso para enviar plantillas.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {blockedByBot && onSwitchToHuman ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void onSwitchToHuman()}
                >
                  Pasar a Asesor
                </Button>
              ) : null}
              {blockedByWindow && canSendTemplate ? (
                <Button type="button" size="sm" onClick={() => onOpenTemplate()}>
                  Enviar plantilla
                </Button>
              ) : null}
              {!blockedByBot && windowOpen && flows.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" size="sm" variant="secondary" disabled={flowBusy}>
                      Iniciar flujo
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="max-w-xs">
                    {flows.map((f) => (
                      <DropdownMenuItem
                        key={f.id}
                        disabled={flowBusy}
                        onSelect={() => void startFlow(f.id, f.name)}
                      >
                        <span className="flex flex-col gap-0.5">
                          <span>{f.name}</span>
                          <span className="font-mono text-[10px] text-muted">
                            {f.trigger_payload}
                          </span>
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          </div>
        ) : null}

        <div
          className={cn(
            'inbox-compose-row',
            surface === 'compose' && 'inbox-compose-row--compose',
          )}
        >
        <div
          className="inbox-compose-bar relative"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setSlash(null)
          }}
        >
          {surface === 'preview' && voicePreviewFile ? (
            <InboxVoiceAttachment
              embedded
              fadingOut={fadingOut}
              file={voicePreviewFile}
              onRemove={() => {
                onReplyFileChange(null)
                primaryActionRef.current?.focus()
              }}
            />
          ) : surface === 'recording' ? (
            <div
              className={cn(
                'inbox-compose-recording inbox-compose-grow flex w-full items-center gap-2',
                fadingOut ? 'inbox-compose-fade-out' : 'inbox-compose-fade',
              )}
            >
              <Button
                ref={cancelRecordingRef}
                type="button"
                variant="ghost"
                size="icon-sm"
                className="shrink-0 rounded-full text-bad"
                aria-label="Descartar grabación"
                title="Descartar grabación"
                disabled={voice.status === 'finishing' || fadingOut}
                onClick={() => {
                  sendAfterRecordRef.current = false
                  voice.cancel()
                }}
              >
                <Trash2 size={18} className="text-bad" />
              </Button>
              <div className="flex min-w-0 flex-1 items-center gap-2 px-1 text-sm">
                {voice.status === 'recording' && !fadingOut ? (
                  <span aria-hidden="true" className="inbox-compose-rec-dot" />
                ) : null}
                {voice.status === 'requesting' || voice.status === 'finishing' ? (
                  <span role="status" className="truncate text-muted">
                    {voice.status === 'requesting'
                      ? 'Esperando micrófono…'
                      : 'Preparando audio…'}
                  </span>
                ) : (
                  <span role="status" className="sr-only">Grabando</span>
                )}
                {voice.status === 'recording' || voice.status === 'finishing' || fadingOut ? (
                  <span
                    role="timer"
                    aria-label="Tiempo de grabación"
                    className="font-mono tabular-nums"
                  >
                    {Math.floor(voice.elapsedSeconds / 60)}:
                    {String(voice.elapsedSeconds % 60).padStart(2, '0')}
                  </span>
                ) : null}
              </div>
            </div>
          ) : surface === 'compose' ? (
            <>
              <div className="inbox-compose-tools">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Adjuntar archivo"
                      aria-label="Adjuntar archivo"
                      data-inbox-guide="chat-attach"
                    >
                      <Paperclip size={20} strokeWidth={1.75} />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {ATTACH_OPTIONS.map((opt) => (
                      <DropdownMenuItem key={opt.key} className="gap-2 pointer-coarse:min-h-11" onSelect={() => pickAttachment(opt.accept)}>
                        <opt.icon size={16} /> {opt.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={fileAccept}
                  className="sr-only"
                  onChange={(event) => {
                    attachFiles(Array.from(event.currentTarget.files ?? []))
                    event.currentTarget.value = ''
                  }}
                />

                <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
                  <PopoverTrigger asChild>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Insertar emoji" title="Emoji">
                      <Smile size={20} strokeWidth={1.75} />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-auto p-2">
                    <div className="grid grid-cols-5 gap-1">
                      {COMMON_EMOJIS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          className="rounded-md px-1 py-0.5 text-lg hover:bg-accent-soft"
                          onClick={() => insertEmoji(emoji)}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>

                <Toggle
                  size="sm"
                  pressed={boldOn}
                  title="Negrita"
                  aria-label="Negrita"
                  onPressedChange={() => applyFormat('*')}
                >
                  <Bold size={18} />
                </Toggle>
                <Toggle
                  size="sm"
                  pressed={italicOn}
                  title="Cursiva"
                  aria-label="Cursiva"
                  onPressedChange={() => applyFormat('_')}
                >
                  <Italic size={18} />
                </Toggle>
              </div>

              <div className="inbox-compose-field inbox-compose-grow relative">
                <textarea
                  ref={textareaRef}
                  data-inbox-guide="chat-compose"
                  value={replyText}
                  onChange={(event) => {
                    onReplyTextChange(event.target.value)
                    updateQuickReplies(event.currentTarget)
                    signalTyping(event.target.value)
                  }}
                  onBlur={stopTyping}
                  onSelect={(event) => {
                    syncFormatToggles(event.currentTarget)
                    if (showNotes) updateQuickReplies(event.currentTarget)
                  }}
                  onKeyDown={onTextareaKeyDown}
                  rows={1}
                  aria-label="Escribe un mensaje"
                  aria-controls={showNotes ? notesListId : undefined}
                  placeholder="Mensaje o / para atajos"
                  className="inbox-compose-textarea focus-visible:ring-1 focus-visible:ring-accent"
                />
                {showNotes && (
                  <div
                    ref={quickRepliesRef}
                    id={notesListId}
                    role="region"
                    aria-label="Respuestas rápidas"
                    className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-60 max-w-lg overflow-y-auto rounded-xl border border-line bg-surface-strong p-2"
                    onKeyDown={(event) => {
                      if (event.key !== 'Escape') return
                      event.preventDefault()
                      setSlash(null)
                      textareaRef.current?.focus()
                    }}
                  >
                    <p className="flex items-center gap-1.5 px-2 py-1 text-xs text-muted"><Zap size={14} /> Respuestas rápidas</p>
                    <p role="status" className={selectedNote ? 'sr-only' : 'px-2 py-1 text-xs text-muted'}>
                      {selectedNote
                        ? `${selectedNote.title}. ${selectedNote.preview}`
                        : notesLoading ? 'Cargando respuestas…' : 'No hay respuestas que coincidan.'}
                    </p>
                    {quickReplies.length > 0 && (
                      <ul>
                        {quickReplies.map((note) => (
                          <li key={note.id}>
                            <button
                              type="button"
                              aria-current={note.id === selectedNote?.id ? 'true' : undefined}
                              className={cn(
                                'block w-full rounded-md px-2 py-1.5 text-left hover:bg-accent-soft focus-visible:ring-1 focus-visible:ring-accent',
                                note.id === selectedNote?.id && 'bg-accent-soft',
                              )}
                              onClick={() => insertQuickReply(note.body)}
                            >
                              <span className="block truncate text-sm font-medium">{note.title}</span>
                              <span className="block truncate text-xs text-muted">{note.preview}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="inbox-compose-actions">
                <InboxAdvisorNotesPopover
                  notes={notes}
                  loading={notesLoading}
                  loadNotes={loadNotes}
                  onInsert={(text) => insertQuickReply(text, false)}
                />

                {hasSecondary ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button" variant="ghost" size="icon-sm"
                        disabled={flowBusy}
                        className="rounded-full text-muted"
                        aria-label="Más acciones de envío"
                        title="Más acciones"
                      >
                        <ChevronDown size={14} />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="max-w-xs">
                      {windowOpen
                        ? flows.map((f) => (
                            <DropdownMenuItem
                              key={f.id}
                              disabled={flowBusy}
                              onSelect={() => void startFlow(f.id, f.name)}
                            >
                              <span className="flex flex-col gap-0.5">
                                <span>Iniciar flujo: {f.name}</span>
                                <span className="font-mono text-[10px] text-muted">
                                  {f.trigger_payload}
                                </span>
                              </span>
                            </DropdownMenuItem>
                          ))
                        : (
                            <DropdownMenuItem onSelect={() => onOpenTemplate()}>
                              Enviar plantilla
                            </DropdownMenuItem>
                        )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
            </>
          ) : (
            <div className="inbox-compose-grow min-h-[32px]" />
          )}
        </div>
        {surface === 'compose' && onSchedule && hasOutgoing && !replyFile?.voiceNote ? (
          <Button
            ref={scheduleTriggerRef}
            type="button"
            variant="ghost"
            size="icon"
            className="inbox-compose-schedule shrink-0 rounded-full text-muted"
            title="Programar mensaje"
            aria-label="Programar mensaje"
            data-inbox-guide="chat-schedule"
            disabled={sendingReply || schedulingReply}
            onClick={() => {
              setSlash(null)
              stopTyping()
              setScheduleOpen(true)
            }}
          >
            <ClockPlus size={20} strokeWidth={1.75} />
          </Button>
        ) : null}
        {canReply && voice.status === 'recording' ? (
          <Button
            ref={stopRecordingRef}
            type="button"
            size="icon"
            variant="outline"
            className="inbox-compose-primary inbox-compose-fade text-bad"
            aria-label="Detener grabación"
            title="Detener para escuchar"
            onClick={() => {
              sendAfterRecordRef.current = false
              voice.finish()
            }}
          >
            <Square size={16} fill="currentColor" />
          </Button>
        ) : null}
        {canReply ? (
          <Button
            ref={primaryActionRef}
            type={recording || !showSend ? 'button' : 'submit'}
            size="icon"
            className="inbox-compose-primary"
            data-inbox-guide={primaryIconState === 'mic' && voice.status === 'idle' ? 'chat-voice' : undefined}
            disabled={
              sendingReply
              || schedulingReply
              || voice.status === 'requesting'
              || voice.status === 'finishing'
            }
            aria-label={primaryLabel}
            title={primaryLabel}
            onClick={
              voice.status === 'recording'
                ? () => {
                    sendAfterRecordRef.current = true
                    voice.finish()
                  }
                : showSend
                  ? undefined
                  : () => {
                      sendAfterRecordRef.current = false
                      setSlash(null)
                      stopTyping()
                      void voice.start()
                    }
            }
          >
            <span className="inbox-compose-icon-swap" data-state={primaryIconState} aria-hidden="true">
              <span className="inbox-compose-icon-swap__icon" data-icon="mic">
                <Mic size={20} strokeWidth={1.75} />
              </span>
              <span className="inbox-compose-icon-swap__icon" data-icon="send">
                <SendHorizontal size={20} strokeWidth={1.75} />
              </span>
              <span className="inbox-compose-icon-swap__icon" data-icon="busy">
                <LoaderCircle size={20} className="motion-safe:animate-spin" />
              </span>
            </span>
          </Button>
        ) : null}
        </div>

        {canReply ? (
          <p
            data-inbox-guide="chat-shortcuts"
            className={cn(
              'inbox-compose-hint-inline muted hidden sm:block',
              (recording || replyFile?.voiceNote) && 'invisible',
            )}
            aria-hidden={recording || replyFile?.voiceNote || undefined}
          >
            Enter para enviar · Shift + Enter para nueva línea
          </p>
        ) : null}
      </form>
      {onSchedule && scheduleOpen ? (
        <InboxScheduleMessageDialog
          onOpenChange={setScheduleOpen}
          busy={schedulingReply}
          serviceWindowEndsAt={serviceWindowEndsAt}
          restoreFocus={() => {
            const trigger = scheduleTriggerRef.current
            if (trigger && !trigger.disabled) trigger.focus()
            else textareaRef.current?.focus()
          }}
          onConfirm={async (scheduledAtIso) => {
            const ok = await onSchedule(scheduledAtIso)
            if (ok) setScheduleOpen(false)
          }}
        />
      ) : null}
      {confirmDialog}
    </>
  )
}
