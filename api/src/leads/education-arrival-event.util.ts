/** Evento `education.lead.arrival` (fase 3): mali-whatsapp avisa a ONE cada llegada registrada. */

type Obj = Record<string, unknown>;

export function arrivalEventId(area: string, eventKey: string) {
  return `wa-entry-${area}-${eventKey}`;
}

const text = (value: unknown): string | null => {
  if (value == null) return null;
  const out = String(value).trim();
  return out || null;
};

export function educationArrivalEvent(input: {
  entry: {
    area: string;
    event_key: string;
    occurred_at: Date;
    program_id: number | null;
    channel: string;
    source_key: string | null;
    source_label: string | null;
    classification: string;
    cycle_id: number | null;
    contact_id: number;
    contact: {
      name: string | null; last_name: string | null; phone: string | null;
      email: string | null; dni: string | null; whatsapp_user_id: string | null;
    };
    origin: { payload: unknown } | null;
    cycle: {
      lead_status: { slug: string } | null; assigned_user: { email: string | null } | null;
      last_interaction_at?: Date | null; closed_at?: Date | null; close_reason?: string | null;
    } | null;
  };
  category: string;
  conversationId: number | null;
  waUsername: string | null;
  /** Línea de WhatsApp por la que llegó (id de Meta): ONE la traduce a sede. */
  waPhoneNumberId?: string | null;
  firstMessageText: string | null;
  /** Celular que trae el mensaje: si ya es de otro contacto (otra línea, otro BSUID), este queda sin teléfono. */
  senderPhone?: string | null;
}) {
  const { entry } = input;
  const origin = (entry.origin?.payload && typeof entry.origin.payload === 'object' && !Array.isArray(entry.origin.payload)
    ? entry.origin.payload : {}) as Obj;
  const meta = origin.meta && typeof origin.meta === 'object' ? origin.meta as Obj : {};
  return {
    // Estable por llegada: un reintento del outbox no duplica en ONE.
    eventId: arrivalEventId(entry.area, entry.event_key),
    eventType: 'education.lead.arrival',
    occurredAt: entry.occurred_at,
    payload: {
      area: entry.area,
      program_id: entry.program_id,
      category: input.category,
      // Tal cual los guarda mali-whatsapp; ONE los traduce a Fuente y Medio.
      channel: entry.channel,
      source_key: entry.source_key,
      source_label: entry.source_label,
      event_key: entry.event_key,
      classification: entry.classification,
      occurred_at: entry.occurred_at.toISOString(),
      wa_cycle_id: entry.cycle_id,
      wa_contact_id: entry.contact_id,
      conversation_id: input.conversationId,
      phone: text(entry.contact.phone) ?? text(input.senderPhone),
      email: text(entry.contact.email),
      document_id: text(entry.contact.dni),
      wa_user_id: text(entry.contact.whatsapp_user_id),
      wa_username: text(input.waUsername),
      wa_phone_number_id: text(input.waPhoneNumberId),
      name: text(entry.contact.name),
      last_name: text(entry.contact.last_name),
      first_message_text: text(input.firstMessageText),
      // Lo que trae el origen, sin agrupar.
      form_name: text(origin.form_name),
      ad_headline: text(origin.headline),
      ad_id: text(origin.ad_id ?? origin.source_id),
      campaign: text(origin.utm_campaign) ?? text(meta.campaign_name),
      course: text(origin.curso),
      // Etapa y asesor del ciclo en mali-whatsapp: ONE los adopta al enlazarlo (hasta la fase 5 asigna mali-whatsapp).
      stage_slug: text(entry.cycle?.lead_status?.slug),
      assigned_email: text(entry.cycle?.assigned_user?.email),
      // Estado del ciclo al enviar: ONE decide con esto cómo entra un ciclo histórico (fase 4).
      wa_last_interaction_at: entry.cycle?.last_interaction_at?.toISOString() ?? null,
      wa_closed_at: entry.cycle?.closed_at?.toISOString() ?? null,
      wa_close_reason: text(entry.cycle?.close_reason),
    },
  };
}
