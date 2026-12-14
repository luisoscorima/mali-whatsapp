import { useState } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { Button } from '@/shared/ui/shadcn/button'
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/shared/ui/shadcn/dialog'
import {
  defaultReading, readingFonts, readingSizes, readingSpacing, readingStyle, type ReadingSettings,
} from './chatReading'

export function ChatReadingDialog({ value, save, close }: {
  value: ReadingSettings
  save: (settings: ReadingSettings) => void
  close: () => void
}) {
  const [draft, setDraft] = useState(value)
  return (
    <Dialog open onOpenChange={open => { if (!open) close() }}>
      <DialogContent className="max-h-[90dvh] w-[min(94vw,460px)] text-ink">
        <DialogHeader className="py-3">
          <div className="flex items-center justify-between">
            <DialogTitle>Lectura del chat</DialogTitle>
            <Button variant="ghost" size="icon" aria-label="Cerrar sin guardar" onClick={close}><X size={18} /></Button>
          </div>
          <DialogDescription>Se guarda en este navegador para tu cuenta.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3 py-3 text-sm">
          <label className="block space-y-2">
            <span className="font-medium">Fuente de los mensajes</span>
            <select className="inbox-filter-control h-11 w-full" value={draft.font}
              onChange={event => setDraft({ ...draft, font: event.target.value as ReadingSettings['font'] })}>
              {Object.entries(readingFonts).map(([key, font]) => <option key={key} value={key}>{font.name}</option>)}
            </select>
          </label>
          <fieldset>
            <legend className="mb-2 font-medium">Tamaño en píxeles</legend>
            <div className="grid grid-cols-6 gap-1">
              {readingSizes.map(size => (
                <Button key={size} variant={draft.size === size ? 'default' : 'outline'} className="h-11 px-0"
                  aria-pressed={draft.size === size} onClick={() => setDraft({ ...draft, size })}>
                  {size}
                </Button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 font-medium">Interlineado</legend>
            <div className="grid grid-cols-3 gap-1">
              {(Object.keys(readingSpacing) as ReadingSettings['spacing'][]).map(spacing => (
                <Button key={spacing} variant={draft.spacing === spacing ? 'default' : 'outline'}
                  className="h-11 px-0 text-xs" aria-pressed={draft.spacing === spacing}
                  onClick={() => setDraft({ ...draft, spacing })}>
                  {spacing}
                </Button>
              ))}
            </div>
          </fieldset>
          <section className="inbox-layout-wa rounded-xl bg-wa-chat-bg p-3" style={readingStyle(draft)}>
            <h3 className="mb-2 text-xs font-medium text-muted">Vista previa</h3>
            <div className="chat-bubble chat-bubble--in">
              <div className="chat-bubble__text">¿Hay <strong>taller</strong> el sábado a las <em>11:00</em>?</div>
              <div className="chat-bubble__meta">10:42</div>
            </div>
          </section>
        </DialogBody>
        <DialogFooter className="justify-between px-4 py-3">
          <Button variant="ghost" className="h-11 px-2" onClick={() => setDraft(defaultReading)}>
            <RotateCcw size={14} /> Restablecer
          </Button>
          <Button className="h-11" onClick={() => save(draft)}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
