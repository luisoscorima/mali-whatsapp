import { CalendarClock } from 'lucide-react'
type ChatTimelineDateMarkerProps = {
  label: string
}

export function ChatTimelineDateMarker({ label }: ChatTimelineDateMarkerProps) {
  return (
    <div className="chat-timeline-date" role="separator" aria-label={label} data-chat-date={label}>
      <span className="chat-timeline-date__label">{label}</span>
    </div>
  )
}

type ChatTimelineEventMarkerProps = {
  label: string
  action?: 'view_scheduled'
  onAction?: () => void
}

export function ChatTimelineEventMarker({
  label,
  action,
  onAction,
}: ChatTimelineEventMarkerProps) {
  if (action === 'view_scheduled') {
    return (
      <div className="chat-timeline-event chat-timeline-event--pill" role="status">
        <span className="chat-timeline-event__pill" aria-label={label}>
          <CalendarClock size={14} />
          <span>{label}</span>
          {onAction ? (
            <>
              <span aria-hidden> -</span>
              <button
                type="button"
                className="chat-timeline-event__link"
                onClick={onAction}
              >
                Ver
              </button>
            </>
          ) : null}
        </span>
      </div>
    )
  }

  return (
    <p className="chat-timeline-event muted" aria-label={label}>
      {label}
    </p>
  )
}
