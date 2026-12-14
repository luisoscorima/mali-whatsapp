import { Moon, Sun } from 'lucide-react'
import { useTheme } from './useTheme'

export function ThemeToggle({ className }: { className: string }) {
  const { theme, toggleTheme } = useTheme()
  const Icon = theme === 'dark' ? Sun : Moon
  const label = theme === 'dark' ? 'Activar modo claro' : 'Activar modo oscuro'

  return (
    <button
      type="button"
      className={`theme-toggle ${className}`}
      onClick={toggleTheme}
      title={label}
      aria-label={label}
    >
      <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
    </button>
  )
}
