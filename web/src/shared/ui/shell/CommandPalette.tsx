import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Command } from 'cmdk'
import { Search, Command as CommandIcon, X } from 'lucide-react'
import { Button } from '../shadcn/button'
import { Dialog, DialogContent, DialogTitle } from '../shadcn/dialog'

export type PaletteAction = {
  label: string
  icon: ReactNode
  run: () => void
  shortcut?: string
  hint?: string
  id?: string
}

type Props = {
  modules: { label: string; to: string; icon: ReactNode }[]
  actions?: PaletteAction[]
  views?: PaletteAction[]
  chats?: () => PaletteAction[]
}

export function CommandPalette({ modules, actions = [], views = [], chats }: Props) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const previousFocus = useRef<HTMLElement | null>(null)

  function show() {
    previousFocus.current = document.activeElement as HTMLElement | null
    setOpen(true)
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (open || event.defaultPrevented || event.isComposing || event.repeat || event.shiftKey ||
          document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"], .driver-active')) return
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        show()
        return
      }
      if (!event.altKey || event.ctrlKey || event.metaKey ||
          (event.target instanceof HTMLElement && (event.target.isContentEditable ||
            event.target.closest('input,textarea,select,[role="combobox"],[role="textbox"]')))) return
      const key = event.key === 'ArrowUp' ? '↑' : event.key === 'ArrowDown' ? '↓' : event.key.toUpperCase()
      const action = actions.find(item => item.shortcut === 'Alt + ' + key)
      if (action) {
        event.preventDefault()
        action.run()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, actions])

  function group(title: string, items: PaletteAction[]) {
    if (!items.length) return null
    return (
      <Command.Group heading={title}>
        {items.map(item => (
          <Command.Item
            key={item.id ?? item.label}
            value={title + ':' + (item.id ?? item.label)}
            keywords={[item.label, item.hint ?? '']}
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm data-[selected=true]:bg-accent-soft"
            onSelect={() => {
              setOpen(false)
              requestAnimationFrame(item.run)
            }}
          >
            {item.icon}
            <span className="truncate">{item.label}</span>
            {item.hint && <span className="ml-auto truncate text-xs text-muted">{item.hint}</span>}
            {item.shortcut && <kbd className="ml-auto text-xs text-muted">{item.shortcut}</kbd>}
          </Command.Item>
        ))}
      </Command.Group>
    )
  }

  return (
    <>
      <Button size="icon" variant="ghost" aria-label="Abrir comandos" aria-keyshortcuts="Control+k Meta+k"
        title="Comandos (Ctrl + K o ⌘ K)" onClick={show}>
        <CommandIcon size={17} />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined} className="w-[min(94vw,540px)] overflow-hidden text-ink"
          onCloseAutoFocus={event => {
            event.preventDefault()
            previousFocus.current?.focus({ preventScroll: true })
          }}>
          <DialogTitle className="sr-only">Comandos y navegación</DialogTitle>
          <Command className="min-h-0" label="Comandos y navegación" loop>
            <div className="flex items-center gap-3 border-b border-line px-4 py-2">
              <Search size={18} />
              <Command.Input autoFocus placeholder={chats ? "Buscar chats, vistas o acciones…" : "Buscar módulos…"} className="min-w-0 flex-1 bg-transparent outline-none" />
              <Button size="icon" variant="ghost" aria-label="Cerrar comandos" onClick={() => setOpen(false)}><X size={18} /></Button>
            </div>
            <Command.List className="max-h-[55dvh] overflow-y-auto p-2 [&_svg]:size-4 [&_svg]:shrink-0 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted">
              <Command.Empty className="p-4 text-sm">Sin coincidencias.</Command.Empty>
              {group('Acciones', actions)}
              {group('Vistas guardadas', views)}
              {group('Módulos', modules.map(m => ({ ...m, run: () => navigate(m.to) })))}
              {group('Chats de esta página', open && chats ? chats() : [])}
            </Command.List>
            <div className="hidden gap-4 border-t border-line px-5 py-3 text-xs text-muted md:flex">
              <span>Ctrl / ⌘ + K · Comandos</span><span>↑ ↓ · Navegar</span><span>Enter · Elegir</span><span>Esc · Cerrar</span>
            </div>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  )
}
