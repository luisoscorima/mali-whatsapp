/** Campos mínimos para marcar venta_exitosa / convertido (RQ0017). */

const PLACEHOLDER_NAMES = new Set([
  'lead',
  'contacto',
  'sin nombre',
  'usuario',
  'whatsapp',
]);

export type SaleReadyContact = {
  name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  whatsapp_user_id?: string | null;
  email?: string | null;
  dni?: string | null;
};

export type SaleReadyCycle = {
  program_id?: number | null;
  area?: string | null;
};

export type SaleReadyMissingField =
  | 'nombre'
  | 'apellido'
  | 'dni'
  | 'email'
  | 'telefono'
  | 'categoria';

function clean(value?: string | null): string {
  return (value ?? '').trim();
}

function isUsablePersonName(value: string): boolean {
  if (value.length < 2) return false;
  const normalized = value.toLowerCase().replace(/\s+/g, ' ');
  if (PLACEHOLDER_NAMES.has(normalized)) return false;
  // Solo dígitos / teléfono como nombre
  if (/^[\d+\s\-()]+$/.test(normalized)) return false;
  return true;
}

function hasCategoria(cycle: SaleReadyCycle): boolean {
  if (cycle.program_id != null && cycle.program_id > 0) return true;
  // General = área educacion sin program_id; CA/EP legacy por area slug.
  const area = clean(cycle.area).toLowerCase();
  return (
    area === 'educacion' ||
    area === 'educacion_ca' ||
    area === 'educacion_ep'
  );
}

/** Lista de campos faltantes; vacía si puede cerrar como venta. */
export function missingFieldsForVentaExitosa(
  contact: SaleReadyContact,
  cycle: SaleReadyCycle,
): SaleReadyMissingField[] {
  const missing: SaleReadyMissingField[] = [];
  if (!isUsablePersonName(clean(contact.name))) missing.push('nombre');
  if (!isUsablePersonName(clean(contact.last_name))) missing.push('apellido');
  if (!clean(contact.dni)) missing.push('dni');
  if (!clean(contact.email) || !clean(contact.email).includes('@')) missing.push('email');
  if (!clean(contact.phone) && !clean(contact.whatsapp_user_id)) missing.push('telefono');
  if (!hasCategoria(cycle)) missing.push('categoria');
  return missing;
}

/**
 * Pago reportado: el asesor concreta la venta (pide ficha completa) y el ciclo sigue
 * abierto hasta asociar el pago o cerrar sin pago, que lo pasan a Venta exitosa.
 */
export function isPaymentReportedStatusSlug(slug?: string | null): boolean {
  return slug?.trim().toLowerCase().replace(/[\s-]+/g, '_') === 'pago_reportado';
}

/** Venta exitosa la pone el cierre por pago (Caja), no el asesor. */
export function isSaleStatusSlug(slug?: string | null): boolean {
  const status = slug?.trim().toLowerCase().replace(/[\s-]+/g, '_') ?? '';
  return status === 'venta_exitosa' || status === 'convertido';
}

/**
 * ¿Este cambio de estado cierra el ciclo YA?
 * Pago reportado NO (Option A: cierra al confirmar pago/Caja).
 * no_interesado / sin_respuesta / inactividad / perdido / vencido SÍ.
 */
export function statusClosesEducationCycle(slug?: string | null): boolean {
  if (isPaymentReportedStatusSlug(slug)) return false;
  const status = slug?.trim().toLowerCase().replace(/[\s-]+/g, '_') ?? '';
  return (
    status === 'perdido' ||
    status === 'no_interesado' ||
    status === 'sin_respuesta' ||
    status === 'inactividad' ||
    status === 'vencido'
  );
}

/** Medio de pago cuando la operación no está en Treasury (Caja lo valida en ONE). Todos exigen N° de operación. */
export const PAYMENT_METHODS_WITHOUT_TREASURY = [
  'efectivo',
  'tarjeta',
  'enlace_niubiz',
  'transferencia_ibk',
  'transferencia_bcp_ah',
  'transferencia_bcp_cte',
  'dscto_planilla',
  'beca',
  'yape',
  'plin',
  'plataforma_pago_efectivo',
  'mercado_pago',
] as const;
