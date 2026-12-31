import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/** Una parte de «Reportar pago»: caja con icono y título, igual que en MALI ONE. */
export function PaymentSection({ Icon, title, hint, children }: { Icon: LucideIcon; title: string; hint?: string; children: ReactNode }) {
  return <section className="rounded-lg border border-line text-sm" aria-label={title}>
    <header className="flex flex-wrap items-center gap-x-2 px-3 py-2">
      <Icon size={16} aria-hidden="true" className="shrink-0 text-accent" />
      <h3 className="font-semibold">{title}</h3>
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </header>
    <div className="space-y-3 border-t border-line p-3">{children}</div>
  </section>
}
