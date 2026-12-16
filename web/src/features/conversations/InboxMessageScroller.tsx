import { ArrowDown } from 'lucide-react'
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Button } from '@/shared/ui/shadcn/button'
import { cn } from '@/lib/utils'

export type InboxMessageScrollerHandle = {
  scrollToBottom: (behavior?: ScrollBehavior) => void
  scrollToMessage: (messageId: number, behavior?: ScrollBehavior) => void
  isNearBottom: () => boolean
  preserveScrollOnPrepend: () => void
}

type InboxMessageScrollerProps = {
  conversationId: number
  scrollToMessageId?: number | null
  children: ReactNode
  className?: string
  onLoadOlder?: () => void
  onLoadNewer?: () => void
  onJumpToLatest?: () => void
}

function nearBottom(element: HTMLElement, threshold = 120): boolean {
  return (
    element.scrollHeight - element.scrollTop - element.clientHeight < threshold
  )
}

export const InboxMessageScroller = forwardRef<
  InboxMessageScrollerHandle,
  InboxMessageScrollerProps
>(function InboxMessageScroller(
  {
    conversationId,
    scrollToMessageId,
    children,
    className,
    onLoadOlder,
    onLoadNewer,
    onJumpToLatest,
  },
  ref,
) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const viewportSize = useRef({ width: 0, height: 0, scrollHeight: 0 })
  const [showJump, setShowJump] = useState(false)
  const [floatingDate, setFloatingDate] = useState<string | null>(null)
  const anchorRef = useRef<{ height: number; top: number } | null>(null)
  const pinnedRef = useRef(true)
  const previousTopRef = useRef(0)
  const userScrollRef = useRef(false)

  const updateFloatingDate = useCallback(() => {
    const el = viewportRef.current
    if (!el) return
    const markers = el.querySelectorAll<HTMLElement>('[data-chat-date]')
    if (!markers.length) {
      setFloatingDate(null)
      return
    }
    const top = el.getBoundingClientRect().top + 8
    let current: string | null = null
    for (const marker of markers) {
      if (marker.getBoundingClientRect().top <= top) {
        current = marker.dataset.chatDate ?? null
      } else break
    }
    setFloatingDate(current)
  }, [])

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = viewportRef.current
    if (!el) return
    pinnedRef.current = true
    el.scrollTo({ top: el.scrollHeight, behavior })
    setShowJump(false)
  }, [])

  const scrollToMessage = useCallback(
    (messageId: number, behavior: ScrollBehavior = 'smooth') => {
      const el = viewportRef.current?.querySelector(`#chat-msg-${messageId}`)
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior, block: 'center' })
        pinnedRef.current = nearBottom(viewportRef.current!, 4)
        setShowJump(!nearBottom(viewportRef.current!))
      }
    },
    [],
  )

  // El teclado, la ficha y las citas cambian el tamaño útil sin cambiar de hilo.
  // Seguir el final únicamente si el usuario estaba allí antes del cambio.
  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      viewportSize.current = { width: el.clientWidth, height: el.clientHeight, scrollHeight: el.scrollHeight }
      if (!el.clientHeight || anchorRef.current) return
      if (pinnedRef.current) {
        userScrollRef.current = false
        el.scrollTop = el.scrollHeight
      }
      previousTopRef.current = el.scrollTop
      setShowJump(!nearBottom(el))
    })
    observer.observe(el)
    if (contentRef.current) observer.observe(contentRef.current)
    return () => observer.disconnect()
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      scrollToBottom,
      scrollToMessage,
      isNearBottom: () => {
        const el = viewportRef.current
        return el ? nearBottom(el) : true
      },
      preserveScrollOnPrepend: () => {
        const el = viewportRef.current
        if (!el) return
        anchorRef.current = { height: el.scrollHeight, top: el.scrollTop }
      },
    }),
    [scrollToBottom, scrollToMessage],
  )

  useLayoutEffect(() => {
    const el = viewportRef.current
    const anchor = anchorRef.current
    if (!el || !anchor) return
    anchorRef.current = null
    userScrollRef.current = false
    el.scrollTop = anchor.top + el.scrollHeight - anchor.height
    previousTopRef.current = el.scrollTop
  }, [children])

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      userScrollRef.current = false
      if (
        scrollToMessageId &&
        viewportRef.current?.querySelector(`#chat-msg-${scrollToMessageId}`)
      ) {
        scrollToMessage(scrollToMessageId, 'auto')
        return
      }
      scrollToBottom('auto')
    })
    return () => cancelAnimationFrame(frame)
  }, [conversationId, scrollToMessageId, scrollToBottom, scrollToMessage])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return

    function onScroll() {
      // WebKit puede emitir scroll por el reajuste del teclado antes del ResizeObserver.
      const { width, height, scrollHeight } = viewportSize.current
      if (width !== el!.clientWidth || height !== el!.clientHeight || scrollHeight !== el!.scrollHeight) return
      pinnedRef.current = nearBottom(el!, 4)
      setShowJump(!nearBottom(el!))
      updateFloatingDate()
      const top = el!.scrollTop
      const previousTop = previousTopRef.current
      previousTopRef.current = top
      // Solo al desplazarse hacia el borde: no recorrer páginas al montar.
      if (!userScrollRef.current) return
      if (top < previousTop && top < 160) {
        userScrollRef.current = false
        onLoadOlder?.()
      }
      if (top > previousTop && nearBottom(el!, 160)) {
        userScrollRef.current = false
        onLoadNewer?.()
      }
    }

    el.addEventListener('scroll', onScroll, { passive: true })
    updateFloatingDate()
    return () => el.removeEventListener('scroll', onScroll)
  }, [conversationId, onLoadOlder, onLoadNewer, updateFloatingDate])

  useEffect(() => {
    updateFloatingDate()
  }, [children, updateFloatingDate])

  return (
    <div className={cn('relative min-h-0 flex-1', className)}>
      {floatingDate ? (
        <div className="chat-timeline-date chat-timeline-date--floating" aria-hidden>
          <span className="chat-timeline-date__label">{floatingDate}</span>
        </div>
      ) : null}
      <div
        ref={viewportRef}
        className="chat-thread--inbox h-full overflow-y-auto"
        style={{ overflowAnchor: 'none' }}
        onWheel={() => {
          userScrollRef.current = true
        }}
        onTouchMove={() => {
          userScrollRef.current = true
        }}
        onPointerDown={() => {
          userScrollRef.current = true
        }}
        onKeyDown={(event) => {
          if (
            [
              'ArrowUp',
              'ArrowDown',
              'PageUp',
              'PageDown',
              'Home',
              'End',
              ' ',
            ].includes(event.key)
          )
            userScrollRef.current = true
        }}
        tabIndex={0}
      >
        <div ref={contentRef} className="chat-thread-stack">{children}</div>
      </div>
      {showJump || onJumpToLatest ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="absolute bottom-14 right-3 z-10 rounded-full shadow-md"
          onClick={() =>
            onJumpToLatest ? onJumpToLatest() : scrollToBottom('smooth')
          }
        >
          Ir al final <ArrowDown size={16} />
        </Button>
      ) : null}
    </div>
  )
})
