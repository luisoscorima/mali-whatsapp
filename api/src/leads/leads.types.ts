export const LEAD_CHANNELS = [
  'meta_lead_form',
  'meta_ctwa',
  'widget',
  'tiktok',
  'import',
  'organic_wa',
  'mali_one_link',
  'web_button',
  'other',
] as const;

export type LeadChannel = (typeof LEAD_CHANNELS)[number];

/** Alta manual desde MALI ONE (RQ0015). Canal persistido: `other`. */
export const MANUAL_LEAD_SOURCE_KEYS = [
  'manual_call',
  'manual_historical',
  'manual_organic',
] as const;

export type ManualLeadSourceKey = (typeof MANUAL_LEAD_SOURCE_KEYS)[number];

export const MANUAL_LEAD_SOURCE_LABELS: Record<ManualLeadSourceKey, string> = {
  manual_call: 'Llamada',
  manual_historical: 'Histórico',
  manual_organic: 'Orgánico manual',
};

export type LeadStatusSeed = {
  slug: string;
  label: string;
  sort_order: number;
  is_default: boolean;
  is_terminal: boolean;
};

/** Otras áreas. Educación usa EDUCATION_LEAD_STATUSES. */
export const DEFAULT_LEAD_STATUSES: LeadStatusSeed[] = [
  { slug: 'nuevo', label: 'Nuevo', sort_order: 0, is_default: true, is_terminal: false },
  { slug: 'contactado', label: 'Contactado', sort_order: 10, is_default: false, is_terminal: false },
  { slug: 'calificado', label: 'Calificado', sort_order: 20, is_default: false, is_terminal: false },
  { slug: 'convertido', label: 'Convertido', sort_order: 30, is_default: false, is_terminal: true },
  { slug: 'perdido', label: 'Perdido', sort_order: 40, is_default: false, is_terminal: true },
];

export const EDUCATION_LEAD_AREAS = ['educacion', 'educacion_ca', 'educacion_ep'] as const;

/** Camino de inscripción: catálogo compartido con MALI ONE y Prospectia («Estados CRM»). */
export const EDUCATION_LEAD_STATUSES: LeadStatusSeed[] = [
  { slug: 'por_contactar', label: 'Por contactar', sort_order: 0, is_default: true, is_terminal: false },
  { slug: 'contactado', label: 'Contactado', sort_order: 10, is_default: false, is_terminal: false },
  { slug: 'evaluando', label: 'Evaluando', sort_order: 20, is_default: false, is_terminal: false },
  { slug: 'interesado', label: 'Interesado', sort_order: 30, is_default: false, is_terminal: false },
  { slug: 'promesa_de_compra', label: 'Promesa de compra', sort_order: 40, is_default: false, is_terminal: false },
  { slug: 'pago_reportado', label: 'Pago reportado', sort_order: 50, is_default: false, is_terminal: false },
  { slug: 'venta_exitosa', label: 'Venta exitosa', sort_order: 60, is_default: false, is_terminal: true },
  { slug: 'no_interesado', label: 'No interesado', sort_order: 70, is_default: false, is_terminal: true },
  { slug: 'sin_respuesta', label: 'Sin respuesta', sort_order: 80, is_default: false, is_terminal: true },
  { slug: 'inactividad', label: 'Inactividad', sort_order: 90, is_default: false, is_terminal: true },
];

/** Slugs viejos de Educación: el ciclo pasa al estado nuevo y el viejo queda inactivo. */
export const EDUCATION_LEGACY_STATUS_SLUGS: Record<string, string> = {
  nuevo: 'por_contactar',
  esperando_respuesta: 'contactado',
  en_conversacion: 'evaluando',
  calificado: 'evaluando',
  promesa_de_pago: 'promesa_de_compra',
  promesa: 'promesa_de_compra',
  convertido: 'venta_exitosa',
  no_contesta: 'sin_respuesta',
  perdido: 'inactividad',
};

export type ContactIdentityInput = {
  phone?: string | null;
  whatsapp_user_id?: string | null;
  dni?: string | null;
  email?: string | null;
  name?: string | null;
  last_name?: string | null;
  opt_in?: boolean;
  opt_in_email?: boolean;
};

export type UpsertOriginInput = {
  area: string;
  channel: LeadChannel;
  external_id: string;
  source_key?: string | null;
  source_label?: string | null;
  payload?: unknown;
  phone?: string | null;
  whatsapp_user_id?: string | null;
  dni?: string | null;
  email?: string | null;
  conversation_id?: number | null;
  program_slug?: string | null;
  first_seen_at?: Date;
  last_seen_at?: Date;
  contact?: ContactIdentityInput;
};
