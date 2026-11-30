export type AdminUserPermissions = {
  role_slug: string | null;
  can_edit_ai_prompt: boolean;
  can_view_audit_logs: boolean;
  can_view_integration: boolean;
  can_edit_business_hours: boolean;
  can_view_reports: boolean;
  can_assign_conversations: boolean;
  can_manage_attributes: boolean;
  can_manage_segments: boolean;
  can_view_conversation_stats: boolean;
  can_view_campaign_stats: boolean;
  can_manage_leads: boolean;
};

export type AdminUserListItem = {
  id: number;
  email: string;
  picture: string | null;
  area: string;
  is_master: boolean;
  must_change_password: boolean;
  created_at: string;
} & AdminUserPermissions;

export type AdminUserDetail = AdminUserListItem & {
  extra_areas: string[];
  categories: string[];
};

export type AdminOnlineUser = {
  email: string;
};

export type AdminOnlineUsersResult = {
  users: AdminOnlineUser[];
  idle_minutes: number;
};

export type AdminMetaSettingsView = {
  global: { verify_token: string; app_secret: string };
  areas: Record<
    string,
    { whatsapp_token: string; phone_number_id: string; waba_id: string }
  >;
};
