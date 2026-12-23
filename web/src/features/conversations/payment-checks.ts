/** Avisos al reportar un pago; ninguno bloquea. Mismas reglas que MALI ONE (`packages/shared/src/educacion-leads.ts`). */

/** Medios cuyo código tiene largo fijo en SIGE; el `*` de adelante es de Caja, para una operación ya usada. */
const PAYMENT_CODES: Record<string, { label: string; hint: string; format: RegExp }> = {
  plataforma_pago_efectivo: {
    label: 'Código CIP', format: /^\*?\d{9}$/,
    hint: 'Tiene 9 dígitos y en el voucher sale junto a «PagoEfectivo». No es el número de operación.',
  },
  enlace_niubiz: { label: 'N° de transacción', format: /^\*?\d{15,16}$/, hint: 'Tiene 15 dígitos (a veces 16).' },
}

/** Nombre, ayuda y aviso del código de la operación según el medio de pago. */
export function paymentCodeField(method: string, code = '') {
  const rule = PAYMENT_CODES[method]
  const wrong = rule && code.trim().length >= 4 && !rule.format.test(code.trim())
  return {
    label: rule?.label ?? 'N° de operación', hint: rule?.hint ?? '',
    warning: wrong ? `Ese ${rule.label} no tiene la cantidad de dígitos esperada. Compáralo con el voucher.` : null,
  }
}

/** Medios sin operación propia: en tarjeta SIGE guarda los 4 últimos dígitos, que se repiten entre clientes. */
export const hasUniqueOperation = (method: string) =>
  Boolean(method) && !['tarjeta', 'efectivo', 'beca', 'dscto_planilla'].includes(method)

/** Cursos del pago en un solo período que SIGE también ofrece después: suele faltar el segundo mes. */
export function singlePeriodWarnings<T extends {
  cursoId: string | null; curso: string; edad: string | null; periodo: string; fechaInicio: string; libres: number
}>(cart: T[], offers: T[]): string[] {
  return [...new Set(cart.map(row => row.cursoId))].flatMap(cursoId => {
    const rows = cart.filter(row => row.cursoId === cursoId)
    if (rows.some(row => row.periodo !== rows[0].periodo)) return []
    const next = offers.filter(row => row.cursoId === cursoId && row.edad === rows[0].edad && row.libres > 0
      && row.periodo !== rows[0].periodo && row.fechaInicio > rows[0].fechaInicio)
      .sort((a, b) => a.fechaInicio.localeCompare(b.fechaInicio))[0]
    return next ? [`${rows[0].curso} va solo en ${rows[0].periodo}. Si el cliente también pagó ${next.periodo}, agrega su horario de ese período.`] : []
  })
}
