export type InboxDatePreset = '7d' | '30d';
export type InboxDateRangeMode = 'default' | 'all' | 'custom' | InboxDatePreset;

export type InboxChatFilter =
  | 'all'
  | 'unread'
  | 'bot'
  | 'human'
  | 'mine'
  | 'unassigned'
  | 'unanswered'
  | 'archived'
  | 'archived_auto'
  | 'archived_manual';

/** Horas máximas restantes de ventana 24h (buckets); 0 = vencida. null = sin filtro. */
export type InboxWindowMaxFilter = 0 | 2 | 6 | 12 | 24 | null;

export type InboxSegmentOption = {
  id?: number;
  category?: string;
  slug: string;
  label: string;
  color_key: string;
  assignment_group?: string | null;
};

export type InboxListItem = {
  id: number;
  phone: string | null;
  whatsapp_user_id: string | null;
  recipient: string;
  last_message_at: string | null;
  unread_message_count?: number | null;
  inbox_unread: boolean;
  conversation_status: string | null;
  assigned_user_id: number | null;
  assigned_user_label: string | null;
  automation_touched_at: string | null;
  contact_name: string;
  wa_profile_name: string | null;
  wa_username: string | null;
  contact_lead_score: number | null;
  contact_segment_slugs: string[];
  preview: string;
  conversation_tags: string[];
  is_virtual: boolean;
  contact_id: number | null;
  matched_message_id: number | null;
  user_service_window_open: boolean;
  last_user_message_at: string | null;
  last_outbound_message_at: string | null;
  archived: boolean;
  line_label: string | null;
  line_display_phone: string | null;
  line_program: string | null;
};

export type InboxPushRow = {
  area: string;
  whatsappLineId: number | null;
  item: InboxListItem;
};

export type InboxListResult = {
  items: InboxListItem[];
  total_count: number;
  /** false cuando el total es estimado (p. ej. búsqueda sin COUNT). */
  total_exact: boolean;
  page: number;
  pages: number;
  unread_count: number;
  archived_count: number;
  ai_area_enabled: boolean;
  can_assign_conversations: boolean;
  segments: InboxSegmentOption[];
  assignable_segments: InboxSegmentOption[];
  categories: Array<{ slug: string; label: string }>;
  filters: {
    q: string;
    /** Si true, también busca en cuerpo de mensajes (más lento). */
    qm: boolean;
    chat: InboxChatFilter;
    window_max: InboxWindowMaxFilter;
    from: string | null;
    to: string | null;
    range: InboxDateRangeMode;
    applied_from: string | null;
    applied_to: string | null;
    segment_slugs: string[];
    include_none: boolean;
    exclude_segment_slugs: string[];
    assignee_ids: number[];
    exclude_assignee_ids: number[];
    status_ids: number[];
    exclude_status_ids: number[];
    categories: string[];
    line_ids: number[];
    /** Pestañas abiertas antes de publicar `line_ids`. */
    line_id: number | null;
  };
};

export type InboxMessageReaction = {
  emoji: string;
  direction: 'inbound' | 'outbound';
};

export type InboxMessageReplyTo = {
  message_id: number;
  preview: string;
  outbound: boolean;
};

export type InboxMessageDelivery = {
  status: 'scheduled' | 'pending' | 'sent' | 'delivered' | 'read' | 'failed';
  label: string;
  retryable?: boolean;
};

export type InboxTimelineEvent = {
  id: string;
  created_at: string;
  label: string;
  action?: 'view_scheduled';
};

export type InboxMessage = {
  id: number;
  direction: string;
  body_text: string | null;
  message_type: string;
  created_at: string;
  is_ai: boolean;
  has_downloadable_media: boolean;
  reaction?: InboxMessageReaction | null;
  reply_to?: InboxMessageReplyTo | null;
  delivery?: InboxMessageDelivery | null;
  scheduled_at?: string | null;
  sender_label?: string | null;
  media_preview?: { url: string; mime?: string | null } | null;
  campaign_preview?: {
    headerText: string;
    headerMediaType: string | null;
    headerMediaUrl: string | null;
    bodyText: string;
    footerText: string;
    buttons: { type: string; text: string; url: string }[];
  } | null;
  campaign_id?: number | null;
  interactive_buttons?: { id: string; title: string }[];
};

export type InboxOtherAreaFicha = {
  area: string;
  contact_id: number;
};

export type InboxContact = {
  name: string | null;
  last_name: string | null;
  phone: string;
  email: string | null;
  dni: string | null;
  lead_score: number | null;
  lead_status: { id: number; slug: string; label: string } | null;
  /** Ciclo de la categoría de la línea (abierto o el último cerrado). */
  lead_cycle_id?: number | null;
  /** false = ciclo cerrado (p. ej. venta exitosa); no confundir con “sin ciclo”. */
  lead_cycle_open?: boolean;
  /** Asesor asignado al ciclo: puede reportar su pago sin el permiso de leads. */
  lead_cycle_assigned_user_id?: number | null;
  segment_slugs: string[];
  /** Fichas activas de la misma persona en otras áreas (aviso operador). */
  other_area_fichas: InboxOtherAreaFicha[];
};

export type InboxMetaAd = {
  id: number;
  meta_source_id: string | null;
  display_name: string | null;
  ad_platform: string | null;
  headline: string | null;
  body: string | null;
  source_url: string | null;
};

export type InboxConversation = {
  id: number;
  phone: string | null;
  whatsapp_user_id: string | null;
  recipient: string;
  status: string;
  last_message_at: string | null;
  last_user_message_at: string | null;
  inbox_unread: boolean;
  archived: boolean;
  contact_id: number | null;
  wa_profile_name: string | null;
  wa_username: string | null;
  meta_ctwa_ad_id: number | null;
  assigned_user_id: number | null;
  assigned_user_label: string | null;
  automation_touched_at: string | null;
  whatsapp_line_id: number | null;
  line_label: string | null;
  line_display_phone: string | null;
  line_program: string | null;
};

export type InboxDetail = {
  conversation: InboxConversation;
  contact: InboxContact | null;
  meta_ad: InboxMetaAd | null;
  messages: InboxMessage[];
  events: InboxTimelineEvent[];
  tags: string[];
  has_older_messages: boolean;
  has_newer_messages: boolean;
  can_reply: boolean;
  reply_blocked_reason: '24h' | 'bot_mode' | null;
  user_service_window_open: boolean;
  user_service_window_ends_at: string | null;
  ai_area_enabled: boolean;
  can_assign_conversations: boolean;
};

export type InboxOlderMessagesResult = {
  messages: InboxMessage[];
  events: InboxTimelineEvent[];
  has_older_messages: boolean;
  has_newer_messages: boolean;
};

export type InboxUnreadCountResult = {
  unread_count: number;
};

export type EnsureConversationResult = {
  id: number;
};

export type OpenChatLine = {
  id: number;
  label: string;
  phone: string | null;
  category: string;
  category_label: string;
};

export type ReplyResult = {
  messages: InboxMessage[];
};

export type UpdateConversationModeResult = {
  status: 'bot' | 'human';
};

export type ConversationAssignee = {
  id: number;
  label: string;
  email: string;
};

export type ConversationAssigneesResult = {
  assignees: ConversationAssignee[];
};

export type AssignConversationResult = {
  assigned_user_id: number | null;
  assigned_user_label: string | null;
};

export type ArchiveConversationResult = {
  archived: boolean;
};

export type MessageReactionResult = {
  ok: true;
  target_message_id: number;
  reaction: InboxMessageReaction | null;
};

export type InboxConversationUpdates = {
  messages: InboxMessage[];
  has_newer_messages: boolean;
  message_reactions: { id: number; reaction: InboxMessageReaction | null }[];
  message_deliveries: { id: number; delivery: InboxMessageDelivery | null }[];
  events: InboxTimelineEvent[];
  conversation: {
    last_message_at: string | null;
    last_user_message_at: string | null;
    status: string;
    inbox_unread: boolean;
    archived: boolean;
    assigned_user_id: number | null;
    assigned_user_label: string | null;
    automation_touched_at: string | null;
  };
  can_reply: boolean;
  reply_blocked_reason: '24h' | 'bot_mode' | null;
  user_service_window_open: boolean;
  user_service_window_ends_at: string | null;
  /** Solo Educación: ciclo vigente del chat (null si no hay). */
  lead?: {
    lead_cycle_id: number;
    lead_cycle_open: boolean;
    lead_score: number | null;
    lead_status: InboxContact['lead_status'];
  } | null;
};
