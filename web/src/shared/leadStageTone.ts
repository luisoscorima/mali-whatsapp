/** Color de cada etapa del ciclo, el mismo de MALI ONE: de frío a cálido, venta en verde, cierres sin venta apagados. */
const DOT: Record<string, string> = {
  por_contactar: 'bg-slate-500',
  contactado: 'bg-sky-500',
  evaluando: 'bg-indigo-500',
  seguimiento: 'bg-indigo-500',
  interesado: 'bg-violet-500',
  promesa_de_compra: 'bg-amber-500',
  negociacion: 'bg-amber-500',
  pago_reportado: 'bg-orange-500',
  venta_exitosa: 'bg-emerald-500',
  convertido: 'bg-emerald-500',
  no_interesado: 'bg-rose-500',
  sin_respuesta: 'bg-zinc-400',
  inactividad: 'bg-zinc-400',
}

/** Clase del punto de color; gris si la etapa no se conoce. */
export function leadStageDot(slug?: string | null): string {
  return DOT[slug ?? ''] ?? 'bg-zinc-300'
}

/**
 * Lo único que el asesor marca a mano (MALI ONE `EDUCACION_MANUAL_STAGES`). Por contactar, Contactado, Sin respuesta e
 * Inactividad son automáticas; Pago reportado sale de «Reportar pago» y Venta exitosa la confirma Caja.
 */
const MANUAL = new Set(['evaluando', 'interesado', 'promesa_de_compra', 'no_interesado'])
export const isManualLeadStage = (slug?: string | null) => MANUAL.has(slug ?? '')
