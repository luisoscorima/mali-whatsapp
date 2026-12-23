import { useState } from 'react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/ui/shadcn/dialog'
import { cn } from '@/lib/utils'

export type ConfirmDialogOptions = {
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  /** Botón de confirmación en rojo (eliminaciones, etc.). */
  tone?: 'default' | 'danger'
}

type PendingConfirm = ConfirmDialogOptions & {
  /** Pide un texto obligatorio con esta etiqueta. */
  reasonLabel?: string
  resolve: (value: string | null) => void
}

/**
 * Reemplazo de `window.confirm` con Dialog shadcn.
 *
 * ```tsx
 * const { confirm, confirmDialog } = useConfirmDialog()
 * if (!(await confirm({ title: '…', description: '…' }))) return
 * // …
 * return <>…{confirmDialog}</>
 * ```
 */
export function useConfirmDialog() {
  const [pending, setPending] = useState<PendingConfirm | null>(null)
  const [reason, setReason] = useState('')

  /** El motivo escrito, o null si cancela. */
  function confirmWithReason(options: ConfirmDialogOptions & { reasonLabel?: string }): Promise<string | null> {
    return new Promise((resolve) => {
      setReason('')
      setPending({ ...options, resolve })
    })
  }

  async function confirm(options: ConfirmDialogOptions): Promise<boolean> {
    return (await confirmWithReason(options)) !== null
  }

  function settle(value: boolean) {
    pending?.resolve(value ? reason.trim() : null)
    setPending(null)
  }

  const confirmDialog = (
    <Dialog
      open={pending != null}
      onOpenChange={(open) => {
        if (!open) settle(false)
      }}
    >
      <DialogContent className="w-[min(96vw,420px)]">
        <DialogHeader>
          <DialogTitle>{pending?.title}</DialogTitle>
          <DialogDescription className="whitespace-pre-line">
            {pending?.description}
          </DialogDescription>
        </DialogHeader>
        {pending?.reasonLabel ? (
          <label className="grid gap-1 text-sm">
            {pending.reasonLabel}
            <input
              value={reason}
              maxLength={300}
              onChange={(event) => setReason(event.target.value)}
              className="w-full rounded-lg border border-line bg-bg px-3 py-2"
            />
          </label>
        ) : null}
        <DialogFooter>
          <DialogClose>{pending?.cancelLabel || 'Cancelar'}</DialogClose>
          <button
            type="button"
            disabled={Boolean(pending?.reasonLabel) && !reason.trim()}
            className={cn(
              'rounded-lg px-3 py-1.5 text-sm text-white disabled:opacity-50',
              pending?.tone === 'danger'
                ? 'bg-bad hover:opacity-90'
                : 'bg-accent hover:opacity-90',
            )}
            onClick={() => settle(true)}
          >
            {pending?.confirmLabel || 'Confirmar'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  return { confirm, confirmWithReason, confirmDialog }
}
