import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { initTheme } from './shared/theme/useTheme'
import { initPalette } from './shared/theme/palettes'
import './index.css'
import App from './App.tsx'

// Tras publicar, una pestaña abierta pide archivos de la versión anterior: se recarga sola, a lo más una vez por minuto.
window.addEventListener('vite:preloadError', (event) => {
  if (Date.now() - Number(sessionStorage.getItem('chunk-reload') ?? 0) < 60_000) return
  sessionStorage.setItem('chunk-reload', String(Date.now()))
  event.preventDefault()
  window.location.reload()
})

initTheme()
initPalette()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
