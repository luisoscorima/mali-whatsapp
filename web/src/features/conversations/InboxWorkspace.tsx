import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChatReadingContext } from '@/shared/theme/chatReading'
import { Check, PanelRightClose, RotateCcw, Rows3, Type, X } from 'lucide-react'
import { Button } from '@/shared/ui/shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/shadcn/popover'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/shared/ui/shadcn/sheet'
import { WaPageContents } from '@/shared/ui/shell/WaLayout'

const densities = { compact: 'Compacta', normal: 'Normal', comfortable: 'Cómoda' }
type Density = keyof typeof densities
const defaults = { density: 'normal' as Density, list: 384, info: 320 }
type Preferences = typeof defaults

function readPreferences(key: string): Preferences {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '{}')
    return {
      density: Object.hasOwn(densities, data.density) ? data.density : defaults.density,
      list: Number.isInteger(data.list) ? data.list : defaults.list,
      info: Number.isInteger(data.info) ? data.info : defaults.info,
    }
  } catch {
    return defaults
  }
}

function Splitter({ label, value, min, max, reverse = false, change, reset }: {
  label: string; value: number; min: number; max: number; reverse?: boolean
  change: (width: number) => void; reset: () => void
}) {
  const drag = useRef<{ x: number; width: number } | null>(null)
  const direction = reverse ? -1 : 1
  const resize = (width: number) => change(Math.round(Math.min(max, Math.max(min, width))))
  return (
    <div role="separator" aria-label={label} aria-orientation="vertical" tabIndex={0}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={value + ' píxeles'}
      title={label + ' · Arrastra o usa las flechas. Doble clic para restablecer.'}
      className="inbox-splitter" onDoubleClick={reset}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') resize(value - direction * 16)
        else if (event.key === 'ArrowRight') resize(value + direction * 16)
        else if (event.key === 'Home') resize(min)
        else if (event.key === 'End') resize(max)
        else return
        event.preventDefault()
      }}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { x: event.clientX, width: value }
      }}
      onPointerMove={event => {
        if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
          resize(drag.current.width + direction * (event.clientX - drag.current.x))
        }
      }}
      onLostPointerCapture={() => { drag.current = null }}
    />
  )
}

const DensityControl = createContext<ReactNode>(null)

export function InboxDensityButton() {
  return useContext(DensityControl)
}

export function InboxWorkspace({ storageKey, info, aside = null, asideOpen = false, onAsideClose, close, children }: {
  storageKey: string
  info: ReactNode
  /** Columna fija (p. ej. ciclo ONE): en escritorio se acopla; en móvil va a un sheet. */
  aside?: ReactNode
  asideOpen?: boolean
  onAsideClose?: () => void
  close: () => void
  children: ReactNode
}) {
  const openReading = useContext(ChatReadingContext)
  const [menuOpen, setMenuOpen] = useState(false)
  const [prefs, setPrefs] = useState(() => readPreferences(storageKey))
  const [viewport, setViewport] = useState(window.innerWidth)
  useEffect(() => {
    const resize = () => setViewport(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useEffect(() => {
    const save = () => {
      try { localStorage.setItem(storageKey, JSON.stringify(prefs)) } catch { /* Preferencias temporales. */ }
    }
    const timer = setTimeout(save, 150)
    window.addEventListener('pagehide', save)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', save)
    }
  }, [prefs, storageKey])

  const asideWidth = 240
  const asideDocked = Boolean(aside) && viewport >= 1100
  // Con columna ONE acoplada, la ficha de contacto va a sheet para no aplastar el chat.
  const docked = Boolean(info) && viewport >= 1280 && !asideDocked
  const infoWidth = Math.min(380, Math.max(280, prefs.info))
  const reserved = (asideDocked ? asideWidth : 0) + (docked ? infoWidth : 0)
  // Reservar el rail y espacio para el chat incluso con los separadores abiertos.
  const listMax = Math.max(320, Math.min(520, viewport - 72 - 440 - reserved))
  const listWidth = Math.min(listMax, Math.max(320, prefs.list))
  const style = {
    '--wa-sidebar-width': listWidth + 'px',
    '--info-width': infoWidth + 'px',
    '--aside-width': asideWidth + 'px',
  } as CSSProperties

  const control = (
    <Popover open={menuOpen} onOpenChange={setMenuOpen}>
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" aria-label="Ajustar bandeja" title="Densidad, paneles y lectura del chat"><Rows3 size={20} strokeWidth={1.75} /></Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 space-y-1 p-2" aria-label="Ajustar bandeja">
        <p className="px-3 py-2 text-xs font-semibold text-muted">Densidad de la bandeja</p>
        {(Object.keys(densities) as Density[]).map(density => (
          <Button key={density} variant="ghost" className="w-full justify-between" aria-pressed={density === prefs.density}
            onClick={() => setPrefs({ ...prefs, density })}>
            {densities[density]} {density === prefs.density && <Check size={15} />}
          </Button>
        ))}
        <Button variant="ghost" className="w-full justify-start" onClick={() => {
          setMenuOpen(false)
          requestAnimationFrame(openReading)
        }}>
          <Type size={16} /> Lectura del chat
        </Button>
        <Button variant="ghost" className="w-full text-xs" onClick={() => setPrefs(defaults)}>
          <RotateCcw size={14} /> Restablecer diseño
        </Button>
      </PopoverContent>
    </Popover>
  )

  const className = [
    'inbox-workspace',
    'density-' + prefs.density,
    docked ? 'is-docked' : '',
    asideDocked ? 'is-aside' : '',
  ].filter(Boolean).join(' ')

  return (
    <WaPageContents style={style} className={className}>
      <DensityControl.Provider value={control}>{children}</DensityControl.Provider>
      {listMax > 320 && <Splitter label="Ancho de la bandeja" min={320} max={listMax} value={listWidth}
        change={list => setPrefs({ ...prefs, list })} reset={() => setPrefs({ ...prefs, list: defaults.list })} />}
      {asideDocked ? (
        <aside className="inbox-one-aside flex min-h-0 flex-col border-l border-line bg-wa-list-bg" aria-label="Ciclo en MALI ONE">
          {aside}
        </aside>
      ) : aside && asideOpen ? (
        <Sheet open onOpenChange={open => { if (!open) onAsideClose?.() }}>
          <SheetContent className="w-[min(100%,320px)] text-ink" aria-describedby={undefined}>
            <SheetHeader className="flex items-center justify-between">
              <SheetTitle>En MALI ONE</SheetTitle>
              <Button size="icon" variant="ghost" aria-label="Cerrar" onClick={onAsideClose}><X size={18} /></Button>
            </SheetHeader>
            {aside}
          </SheetContent>
        </Sheet>
      ) : null}
      {docked ? (
        <aside className="inbox-context relative flex min-h-0 flex-col border-l border-line bg-wa-list-bg" aria-label="Ficha del contacto">
          <Splitter reverse label="Ancho de la ficha" min={280} max={380} value={infoWidth}
            change={width => setPrefs({ ...prefs, info: width })} reset={() => setPrefs({ ...prefs, info: defaults.info })} />
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">Ficha del contacto</h2>
            <Button size="icon-sm" variant="ghost" aria-label="Cerrar ficha" onClick={close}><PanelRightClose size={18} /></Button>
          </div>
          {info}
        </aside>
      ) : info ? (
        <Sheet open onOpenChange={open => { if (!open) close() }}>
          <SheetContent className="w-[min(100%,380px)] text-ink" aria-describedby={undefined}>
            <SheetHeader className="flex items-center justify-between">
              <SheetTitle>Ficha del contacto</SheetTitle>
              <Button size="icon" variant="ghost" aria-label="Cerrar ficha" onClick={close}><X size={18} /></Button>
            </SheetHeader>
            {info}
          </SheetContent>
        </Sheet>
      ) : null}
    </WaPageContents>
  )
}
