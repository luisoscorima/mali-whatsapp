import { Minus, Plus, Receipt, X } from 'lucide-react'
import { useState } from 'react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@/shared/ui/shadcn/dialog'
import { MAX_ZOOM, useImageZoom } from './image-zoom'

type ChatImageLightboxProps = {
  open: boolean
  src: string
  onOpenChange: (open: boolean) => void
  /** Con ciclo en Promesa de compra: cierra el visor y abre «Reportar pago» con esta imagen. */
  onReportPayment?: () => void
}

export function ChatImageLightbox({ open, src, onOpenChange, onReportPayment }: ChatImageLightboxProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="chat-image-lightbox inset-0 left-0 top-0 h-dvh w-screen max-h-none max-w-none translate-x-0 translate-y-0 rounded-none border-0 bg-black/70 p-0 shadow-none"
        aria-describedby={undefined}
      >
        <DialogTitle className="sr-only">Imagen del chat</DialogTitle>
        <ImageZoom src={src} onClose={() => onOpenChange(false)} onReportPayment={onReportPayment} />
        <DialogClose className="chat-image-lightbox__close" title="Cerrar (Esc)">
          <X size={20} aria-hidden="true" /> Cerrar
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}

function ImageZoom({ src, onClose, onReportPayment }: { src: string; onClose: () => void; onReportPayment?: () => void }) {
  const { zoom, zoomIn, zoomOut, reset, imageProps, stageProps } = useImageZoom(onClose)
  return (
    <>
      <div {...stageProps} className="chat-image-lightbox__stage">
        <img {...imageProps} className="chat-image-lightbox__img" src={src} alt="" />
      </div>
      <div className="chat-image-lightbox__zoom">
        <button type="button" aria-label="Reducir zoom" title="Alejar (-)" onClick={zoomOut} disabled={zoom <= 100}>
          <Minus size={18} />
        </button>
        <button type="button" aria-label={`Restablecer zoom, actual ${zoom}%`} title="Ver completa (0)" style={{ width: 64 }} onClick={reset}>
          {zoom}%
        </button>
        <button type="button" aria-label="Aumentar zoom" title="Acercar (+)" onClick={zoomIn} disabled={zoom >= MAX_ZOOM * 100}>
          <Plus size={18} />
        </button>
        {onReportPayment ? (
          <button type="button" style={{ gridAutoFlow: 'column', gap: 6 }} onClick={() => { onClose(); onReportPayment() }}>
            <Receipt size={18} aria-hidden="true" /> Reportar pago
          </button>
        ) : null}
      </div>
    </>
  )
}

/** Miniatura de un comprobante que se abre en el visor. */
export function ZoomableProof({ src, alt, className }: { src: string; alt: string; className: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="block cursor-zoom-in" title="Ampliar imagen" onClick={() => setOpen(true)}>
        <img src={src} alt={alt} className={`${className} rounded-lg border object-contain`} />
      </button>
      <ChatImageLightbox open={open} src={src} onOpenChange={setOpen} />
    </>
  )
}
