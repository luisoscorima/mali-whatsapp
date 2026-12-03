export type ApiSuccess<T> = {
  ok: true;
  data: T;
};

export type ApiFailure = {
  ok: false;
  error: string;
  /** Código de negocio (p. ej. missing_fields / already_exists). */
  code?: string;
  missing_fields?: string[];
};

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export type AuthUser = {
  id: number;
  loginLogId?: number;
  businessAccess?: {
    mode: 'all' | 'restricted';
    lineMode: 'all' | 'restricted';
    lineIds: number[];
    programIds: number[];
    categorySlugs: string[] | null;
    segmentInclude: Array<{ id: number; slug: string; programId: number | null }> | null;
    segmentExclude: Array<{ id: number; slug: string; programId: number | null }>;
  };
  email: string;
  area: string;
  allowedAreas: string[];
  roleSlug: string | null;
  permissions: string[];
  isMaster: boolean;
  isProvisioned: boolean;
  isBootstrapAdmin: boolean;
  mustChangePassword: boolean;
  canEditAiPrompt: boolean;
  canViewAuditLogs: boolean;
  canViewIntegration: boolean;
  canEditBusinessHours: boolean;
  canViewReports: boolean;
  canAssignConversations: boolean;
  canManageAttributes: boolean;
  canManageSegments: boolean;
  canViewConversationStats: boolean;
  canViewCampaignStats: boolean;
  canManageLeads: boolean;
  picture?: string;
};

export type LoginResult = {
  accessToken: string;
  user: AuthUser;
};

export type HealthResult = {
  ok: boolean;
  db?: string;
  error?: string;
};

export type AreaLineInfo = {
  area: string;
  label: string;
  phone_number_id: string;
  display_phone_number: string | null;
};
