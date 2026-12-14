import { createContext, useMemo, useState, type CSSProperties } from 'react'
import { notify } from '@/shared/notify'

export const ChatReadingContext = createContext<() => void>(() => undefined)

export const readingFonts = {
  inter: { name: 'Inter', family: 'var(--font-sans)' },
  source: { name: 'Source Sans 3', family: '"Source Sans 3", var(--font-sans)' },
  atkinson: { name: 'Atkinson Hyperlegible Next', family: '"Atkinson Hyperlegible Next", var(--font-sans)' },
  system: { name: 'Fuente del dispositivo', family: 'system-ui, sans-serif' },
}
export const readingSizes = [14, 15, 16, 17, 18, 20] as const
export const readingSpacing = { Compacto: 1.3, Normal: 1.5, Amplio: 1.75 }

export type ReadingSettings = {
  font: keyof typeof readingFonts
  size: typeof readingSizes[number]
  spacing: keyof typeof readingSpacing
}
export const defaultReading: ReadingSettings = { font: 'inter', size: 16, spacing: 'Normal' }

export function readingStyle(value: ReadingSettings): CSSProperties {
  return {
    '--chat-font': readingFonts[value.font].family,
    '--chat-size': value.size / 16 + 'rem',
    '--chat-spacing': readingSpacing[value.spacing],
  } as CSSProperties
}

function readSettings(key: string): ReadingSettings {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (value && Object.hasOwn(readingFonts, value.font) && readingSizes.includes(value.size)
      && Object.hasOwn(readingSpacing, value.spacing)) return value
  } catch {
    // Si el navegador impide el acceso, se usan los valores predeterminados.
  }
  return defaultReading
}

export function useChatReading(userId: number | undefined) {
  const key = 'mali.chat.reading:' + userId
  const initial = useMemo(() => readSettings(key), [key])
  const [saved, setSaved] = useState<{ key: string; value: ReadingSettings } | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const value = saved?.key === key ? saved.value : initial

  function save(next: ReadingSettings) {
    setSaved({ key, value: next })
    setEditing(null)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      notify.info('Las preferencias se aplicaron, pero el navegador no permitió guardarlas.')
    }
  }

  return {
    value, save, style: readingStyle(value),
    open: () => setEditing(key),
    close: () => setEditing(null),
    editing: userId != null && editing === key,
  }
}
