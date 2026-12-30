export const SEGMENT_NONE_TOKEN = '__none__';

export type SegmentListFilter = {
  slugs: string[];
  includeNone: boolean;
};

export type ContactListItem = {
  id: number;
  name: string;
  last_name: string;
  phone: string | null;
  whatsapp_user_id: string | null;
  wa_username: string | null;
  email: string | null;
  dni: string | null;
  opt_in: boolean;
  opt_in_email: boolean;
  active: boolean;
  created_at: string;
  segment_slugs: string[];
};

export type ContactsListResult = {
  items: ContactListItem[];
  total: number;
  page: number;
  limit: number;
  pages: number;
};

export type AttributeFilterOption = {
  slug: string;
  label: string;
  segment_slug: string | null;
  category?: string;
};

export type AttributeFieldDefinition = {
  id: number;
  segment_slug: string | null;
  slug: string;
  label: string;
  field_type: string;
  options: string[] | null;
  sort_order: number;
  required: boolean;
  category?: string;
};

export type ContactLeadStatus = {
  id: number;
  slug: string;
  label: string;
};

export type ContactOriginSummary = {
  id: number;
  channel: string;
  external_id: string;
  source_key: string | null;
  source_label: string | null;
  payload: unknown;
  first_seen_at: string;
  last_seen_at: string;
};

export type ContactDetail = {
  id: number;
  name: string;
  last_name: string;
  phone: string | null;
  whatsapp_user_id: string | null;
  wa_username: string | null;
  email: string | null;
  dni: string | null;
  opt_in: boolean;
  opt_in_email: boolean;
  active: boolean;
  created_at: string;
  segment_slugs: string[];
  lead_status_id: number | null;
  lead_status: ContactLeadStatus | null;
  attributes: Record<string, string>;
  attribute_definitions: AttributeFieldDefinition[];
  /** Orígenes de captación (widget, Meta, etc.); payload JSON completo. */
  origins: ContactOriginSummary[];
};

export type ContactsFilterOptions = {
  segments: Array<{
    id: number;
    slug: string;
    label: string;
    color_key: string;
    category?: string;
  }>;
  attribute_filters: AttributeFilterOption[];
  attribute_definitions: AttributeFieldDefinition[];
};

export type ListContactsParams = {
  page?: number;
  limit?: number;
  q?: string;
  segment?: string[];
  attr_key?: string;
  attr_value?: string;
  /** null = sin filtro de categoría (todas las autorizadas). */
  categories?: string[] | null;
};

export type ContactsImportResult = {
  imported: number;
  errors: number;
  error_samples: Array<{ line: number; message: string }>;
  duplicate_phones_in_file: number;
  duplicate_rows_in_file: number;
  duplicate_phone_examples: string[];
};

export type ContactsImportJob = {
  status: 'running' | 'done' | 'error';
  filename: string;
  total: number;
  processed: number;
  result: ContactsImportResult | null;
};

export type ContactsImportPreview = {
  ready_to_import: number;
  will_update: number;
  will_create: number;
  /** Teléfonos que no empiezan con 51: internacionales o columna prefix mal arrastrada en Excel. */
  foreign_phones: number;
  foreign_phone_examples: Array<{ line: number; phone: string }>;
  duplicate_emails_skipped: number;
  parse_errors: number;
  error_samples: Array<{ line: number; message: string }>;
  duplicate_phones_in_file: number;
  duplicate_rows_in_file: number;
  duplicate_phone_examples: string[];
};

export type { ContactSummary } from './contact-analytics.util';
