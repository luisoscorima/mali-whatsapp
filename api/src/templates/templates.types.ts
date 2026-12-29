import type { TemplateDisplayContent } from './template-display.util';
import type { TemplateBuilderPayload } from './template-builder.util';

export type TemplateListItem = {
  id: number;
  name: string;
  language: string;
  category: string | null;
  status: string;
  rejection_reason: string | null;
  submitted_at: string | null;
  synced_at: string;
  active: boolean;
  whatsapp_waba_id: number;
  /** Texto buscable: encabezado, cuerpo, pie y botones. */
  search_text: string;
};

/** Cuenta de Meta donde se puede crear una plantilla; sirve en todas sus líneas. */
export type TemplateAccount = {
  id: number;
  label: string;
  is_default: boolean;
  programs: string[];
  line_count: number;
};

export type SendableTemplateListItem = Pick<
  TemplateListItem,
  'id' | 'name' | 'language' | 'category' | 'status' | 'active'
>;

export type TemplateUsageMassCampaign = {
  id: number;
  status: string;
  segment: string;
  total_recipients: number;
  created_at: string;
  scheduled_at: string | null;
};

export type TemplateUsageLinkedFlow = {
  id: number;
  name: string;
  status: string;
  trigger_payload: string;
  button_index: number | null;
};

export type TemplateUsage = {
  mass_campaigns: TemplateUsageMassCampaign[];
  direct_sends_count: number;
  linked_flows: TemplateUsageLinkedFlow[];
};

export type TemplateDetail = Omit<TemplateListItem, 'search_text'> & {
  meta_id: string | null;
  display: TemplateDisplayContent;
  can_edit: boolean;
  builder: TemplateBuilderPayload;
  usage: TemplateUsage;
};

export type TemplateSyncResult = {
  count: number;
};

export type TemplateCreateResult = {
  id: number;
  status: string;
};

export type TemplateValidateResult = {
  valid: true;
};

export type { TemplateDefinition } from './template-definition.util';
