import { CalendarClock, Check, CheckCheck, CircleAlert, Clock, RefreshCw } from 'lucide-react'

export type MessageDeliveryInfo = {
  status: 'scheduled' | 'pending' | 'sent' | 'delivered' | 'read' | 'failed'
  label: string
  retryable?: boolean
}

type ChatDeliveryStatusProps = {
  delivery: MessageDeliveryInfo
  onRetry?: () => void
}

const deliveryIcons = {
  scheduled: CalendarClock,
  pending: Clock,
  sent: Check,
  delivered: CheckCheck,
  read: CheckCheck,
  failed: CircleAlert,
}

export function ChatDeliveryStatus({ delivery, onRetry }: ChatDeliveryStatusProps) {
  const Icon = deliveryIcons[delivery.status]

  return (
    <div
      className={'chat-delivery-row chat-delivery--' + delivery.status}
      title={delivery.label}
      aria-label={delivery.label}
    >
      <span className="chat-delivery-icon" aria-hidden="true">
        <Icon size={16} />
      </span>
      <span className="chat-delivery-label">{delivery.label}</span>
      {delivery.status === 'failed' && onRetry && delivery.retryable !== false ? (
        <button
          type="button"
          className="chat-delivery-retry"
          onClick={(event) => {
            event.stopPropagation()
            onRetry()
          }}
        >
          <RefreshCw size={14} /> Reintentar
        </button>
      ) : null}
    </div>
  )
}
