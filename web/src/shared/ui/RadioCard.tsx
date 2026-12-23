import type { ComponentProps } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Una opción de varias, como botón. El radio nativo sigue debajo, oculto: da las flechas del teclado y el lector de pantalla. */
export function RadioCard({ className, children, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <label
      className={cn(
        'relative block cursor-pointer rounded-lg border border-line py-2 pl-3 pr-9 text-left text-sm transition-colors hover:bg-accent-soft has-checked:border-accent has-checked:bg-accent/10 has-disabled:cursor-not-allowed has-disabled:opacity-60 has-focus-visible:ring-2 has-focus-visible:ring-accent/35',
        className,
      )}
    >
      <input type="radio" className="peer sr-only" {...props} />
      {children}
      <Check aria-hidden="true" className="absolute right-3 top-2.5 size-4 text-accent opacity-0 peer-checked:opacity-100" />
    </label>
  )
}
