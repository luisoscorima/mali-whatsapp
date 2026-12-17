import { Minus, Plus, Receipt, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@/shared/ui/shadcn/dialog'

const MIN_ZOOM = 1
const MAX_ZOOM = 3
const ZOOM_STEP = 0.5

type ChatImageLightboxProps = {
  open: boolean
  src: string
  onOpenChange: (open: boolean) => void
  /** Con ciclo en Promesa de compra: cierra el visor y abre «Reportar pago» con esta imagen. */
  onReportPayment?: () => void
}

export function ChatImageLightbox({ open, src, onOpenChange, onReportPayment }: ChatImageLightboxProps) {
  const [zoom, setZoom] = useState(MIN_ZOOM)
  const stageRef = useRef<HTMLDivElement>(null)

  function setOpen(next: boolean) {
    if (!next) setZoom(MIN_ZOOM)
    onOpenChange(next)
  }

  function changeZoom(delta: number) {
    setZoom((current) =>
      Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((current + delta) * 10) / 10)),
    )
  }

  useEffect(() => {
    const stage = stageRef.current
    if (!open || !stage) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      setZoom((current) =>
        Math.min(
          MAX_ZOOM,
          Math.max(
            MIN_ZOOM,
            Math.round((current + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)) * 10) / 10,
          ),
        ),
      )
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [open])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="chat-image-lightbox inset-0 left-0 top-0 h-dvh w-screen max-h-none max-w-none translate-x-0 translate-y-0 rounded-none border-0 bg-transparent p-0 shadow-none"
        aria-describedby={undefined}
      >
        <DialogTitle className="sr-only">Imagen del chat</DialogTitle>
        <div
          ref={stageRef}
          className="chat-image-lightbox__stage"
          onClick={() => setOpen(false)}
        >
          <img
            className="chat-image-lightbox__img"
            src={src}
            alt=""
            style={{
              maxWidth: `${92 * zoom}vw`,
              maxHeight: `${88 * zoom}vh`,
            }}
            onClick={(event) => event.stopPropagation()}
          />
        </div>
        <DialogClose className="chat-image-lightbox__close" aria-label="Cerrar">
          <X size={20} />
        </DialogClose>
        <div className="chat-image-lightbox__zoom" onClick={(event) => event.stopPropagation()}>
          <button type="button" aria-label="Reducir zoom" onClick={() => changeZoom(-ZOOM_STEP)} disabled={zoom <= MIN_ZOOM}>
            <Minus size={18} />
          </button>
          <button type="button" aria-label={'Restablecer zoom, actual ' + Math.round(zoom * 100) + '%'} onClick={() => setZoom(MIN_ZOOM)}>
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" aria-label="Aumentar zoom" onClick={() => changeZoom(ZOOM_STEP)} disabled={zoom >= MAX_ZOOM}>
            <Plus size={18} />
          </button>
          {onReportPayment ? (
            <button type="button" style={{ gridAutoFlow: 'column', gap: 6 }} onClick={() => { setOpen(false); onReportPayment() }}>
              <Receipt size={18} aria-hidden="true" /> Reportar pago
            </button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
