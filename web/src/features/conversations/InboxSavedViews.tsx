import { Save, Star, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '@/shared/ui/shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/shadcn/popover'
import type { SavedView } from './useInboxSavedViews'

export function InboxSaveViewButton({ views, saveViews, getQuery }: {
  views: SavedView[]
  saveViews: (views: SavedView[]) => boolean
  getQuery: () => string
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const label = name.trim()
    if (!label) return
    if (views.some((view) => view.name.toLocaleLowerCase() === label.toLocaleLowerCase())) {
      setError('Ya existe una vista con ese nombre.')
      return
    }
    if (!saveViews([...views, { name: label, query: getQuery() }])) {
      setError('No se pudo guardar la vista en este navegador.')
      return
    }
    setName('')
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={(next) => {
      if (next) setError('')
      setOpen(next)
    }}>
      <PopoverTrigger asChild>
        <Button size="icon-sm" variant="outline" title="Guardar vista" aria-label="Guardar vista">
          <Save size={16} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Guardar vista" className="max-w-[calc(100vw-24px)]">
        <form onSubmit={save} className="space-y-2">
          <label className="block space-y-1 text-sm">
            <span>Nombre de la vista</span>
            <input type="text" value={name} maxLength={48} required className="inbox-search-input"
              onChange={(event) => {
                setName(event.target.value)
                setError('')
              }} />
          </label>
          {error ? <p role="alert" className="text-xs text-bad">{error}</p> : null}
          <Button type="submit" size="sm" disabled={!name.trim()}>Guardar</Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

export function InboxSavedViewShortcuts({ views, onApply, saveViews }: {
  views: SavedView[]
  onApply: (query: string) => void
  saveViews: (views: SavedView[]) => boolean
}) {
  const [error, setError] = useState('')

  function remove(name: string) {
    const saved = saveViews(views.filter((view) => view.name !== name))
    setError(saved ? '' : 'No se pudo eliminar la vista en este navegador.')
  }

  if (!views.length) return null

  return (
    <div className="inbox-saved-view-bar">
      <ul className="flex min-w-0 gap-1.5 overflow-x-auto p-0.5" aria-label="Vistas guardadas">
        {views.map((view) => (
          <li key={view.name} className="flex shrink-0 items-center">
            <Button
              size="icon-sm" variant="ghost"
              aria-label={`Favorita: ${view.name}`} aria-pressed={!!view.favorite}
              title={view.favorite ? 'Quitar de favoritas' : 'Marcar como favorita'}
              onClick={() => {
                const ok = saveViews(views.map(v => v === view ? { ...v, favorite: !v.favorite } : v))
                setError(ok ? '' : 'No se pudo actualizar la vista en este navegador.')
              }}
            >
              <Star size={15} fill={view.favorite ? 'currentColor' : 'none'} className={view.favorite ? 'text-accent' : ''} />
            </Button>
            <Button
              type="button" size="sm" variant="secondary" className="max-w-44"
              title={view.name} onClick={() => onApply(view.query)}
            >
              <span className="truncate">{view.name}</span>
            </Button>
            <Button
              type="button" size="sm" variant="ghost" className="px-2"
              aria-label={`Eliminar vista ${view.name}`}
              onClick={() => remove(view.name)}
            >
              <X size={14} />
            </Button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="text-xs text-bad">{error}</p>}
    </div>
  )
}
