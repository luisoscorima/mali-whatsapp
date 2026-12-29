/** Avisos y ayudas al reportar un pago. Mismas reglas que MALI ONE (`packages/shared/src/educacion-leads.ts`). */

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
  // El N° de operación de PagoEfectivo empieza con 0 y puede tener los mismos 9 dígitos que el CIP.
  const notCip = method === 'plataforma_pago_efectivo' && /^\*?0\d{7,8}$/.test(code.trim())
  return {
    label: rule?.label ?? 'N° de operación', hint: rule?.hint ?? '',
    warning: notCip ? 'Ese parece el «Número de operación». Copia el «Código CIP» del voucher: suele empezar con 4.'
      : wrong ? `Ese ${rule.label} no tiene la cantidad de dígitos esperada. Compáralo con el voucher.` : null,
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

/** Período que se marca al abrir los horarios: el primero que todavía no empieza; si todos empezaron, el primero. Las ofertas llegan por fecha. */
export const defaultPeriod = (offers: Array<{ periodo: string; fechaInicio: string }>, today: string) =>
  (offers.find(row => row.fechaInicio > today) ?? offers[0])?.periodo

/** Inicio de un Curso Libre como lo usa su código: mes y año («0327»). Entiende también «31/03/2027»; null si no dice un mes y año. */
export function courseStart(value: string | null | undefined): string | null {
  const text = value?.trim() ?? ''
  const found = /^(0[1-9]|1[0-2])(\d{2})$/.exec(text) ?? /^(?:\d{1,2}[/-])?(0?[1-9]|1[0-2])[/-](?:20)?(\d{2})$/.exec(text)
  return found && found[1].padStart(2, '0') + found[2]
}

/** Meses de inicio para elegir: del actual a un año después, y el que ya se reportó. */
export function courseStartOptions(today: string, current?: string | null): Array<[string, string]> {
  const [year, month] = today.split('-').map(Number)
  const months = Array.from({ length: 13 }, (_, index) => new Date(Date.UTC(year, month - 1 + index, 1)))
  const saved = courseStart(current)
  const code = (date: Date) => `${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCFullYear()).slice(2)}`
  if (saved && !months.some(date => code(date) === saved)) months.unshift(new Date(Date.UTC(2000 + Number(saved.slice(2)), Number(saved.slice(0, 2)) - 1, 1)))
  return months.map(date => {
    const name = date.toLocaleDateString('es-PE', { month: 'long', timeZone: 'UTC' })
    return [code(date), `${name[0].toUpperCase()}${name.slice(1)} ${date.getUTCFullYear()} (${code(date)})`]
  })
}

/** RUC con su dígito verificador correcto (módulo 11 de SUNAT). */
export function validRuc(ruc: string): boolean {
  if (!/^(10|15|17|20)\d{9}$/.test(ruc)) return false
  const total = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((sum, weight, index) => sum + weight * Number(ruc[index]), 0)
  return (11 - total % 11) % 10 === Number(ruc[10])
}
