import { statusClosesEducationCycle } from './education-lead-sale-ready.util';

export const EDUCATION_LEAD_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Sin interacción de ningún lado: EP 60 días; CA y demás programas 30 (igual que education_window_days en BD). */
export function educationWindowMs(programSlug?: string | null): number {
  return (programSlug === 'ep' ? 60 : 30) * DAY_MS;
}

const TERMINAL_SLUGS = new Set([
  'convertido',
  'venta_exitosa',
  'perdido',
  'no_interesado',
  'vencido',
]);

export function isTerminalEducationStatusSlug(slug?: string | null): boolean {
  const status = slug?.trim().toLowerCase().replace(/[\s-]+/g, '_') ?? '';
  return TERMINAL_SLUGS.has(status);
}

/**
 * Classifies a commercial intake against the previous cycle in the same category.
 * Closed previous cycles reopen as a new opportunity for explicit commercial entries.
 * Venta exitosa sin closed_at NO cuenta como cerrado (sigue esperando pago).
 * Organic/ambiguous post-close handling is done by the caller (do not open automatically).
 */
export function classifyEducationIntake(input: {
  occurredAt: Date;
  previousInteractionAt?: Date | null;
  previousStatusSlug?: string | null;
  previousClosedAt?: Date | null;
  windowMs?: number;
}): {
  classification: 'new' | 'duplicate' | 'conflict';
  assignmentRule: 'new_number' | 'same_advisor' | 'reassignable' | 'conflict';
  conflictReason: string | null;
} {
  // perdido/no_interesado/vencido (sin venta) o closed_at explícito.
  const previousClosed =
    Boolean(input.previousClosedAt) ||
    statusClosesEducationCycle(input.previousStatusSlug);
  const gap = input.previousInteractionAt
    ? input.occurredAt.getTime() - input.previousInteractionAt.getTime()
    : Infinity;

  if (!input.previousInteractionAt) {
    return { classification: 'new', assignmentRule: 'new_number', conflictReason: null };
  }

  if (previousClosed) {
    return { classification: 'new', assignmentRule: 'reassignable', conflictReason: null };
  }

  if (gap > (input.windowMs ?? EDUCATION_LEAD_WINDOW_MS)) {
    return { classification: 'new', assignmentRule: 'reassignable', conflictReason: null };
  }

  return { classification: 'duplicate', assignmentRule: 'same_advisor', conflictReason: null };
}
