import { useSyncExternalStore } from 'react'

const THEME_KEY = 'mali-theme'
const THEME_COLOR = { light: '#e5ede9', dark: '#0b141a' } as const
export type Theme = 'light' | 'dark'

function readStoredTheme(): Theme | null {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    if (stored === 'dark' || stored === 'light') return stored
  } catch {
    /* ignore */
  }
  return null
}

function systemTheme(): Theme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function updateMobileMeta(theme: Theme) {
  const themeColor = document.querySelector('meta[name="theme-color"]')
  if (themeColor) themeColor.setAttribute('content', THEME_COLOR[theme])

  const appleStatus = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
  if (appleStatus) {
    appleStatus.setAttribute('content', theme === 'dark' ? 'black-translucent' : 'default')
  }
}

const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

function toggleTheme() {
  applyTheme(currentTheme() === 'dark' ? 'light' : 'dark')
}

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  updateMobileMeta(theme)
  listeners.forEach(listener => listener())
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {
    /* ignore */
  }
}

export function initTheme() {
  applyTheme(readStoredTheme() ?? systemTheme())
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, currentTheme, () => 'light' as const)
  return { theme, toggleTheme }
}
