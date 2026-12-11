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

/** Pago reportado se marca con «Reportar pago»; Venta exitosa solo la confirma Caja. */
const NOT_MANUAL = new Set(['pago_reportado', 'venta_exitosa', 'convertido'])
export const isManualLeadStage = (slug?: string | null) => !NOT_MANUAL.has(slug ?? '')
