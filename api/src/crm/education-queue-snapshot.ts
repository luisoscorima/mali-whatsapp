import { Prisma } from '@prisma/client';
import { cycleConversationSql, cycleLastConversationSql } from '../leads/education-lead-lifecycle.util';

export const EDUCATION_QUEUE_PAGE_SIZE = 2500;

export interface EducationQueueCycleRow {
  id: number;
  contact_id: number;
  conversation_id: number | null;
  /** Línea de ese chat: ONE solo ofrece asesores que pueden abrirla. */
  wa_phone_number_id: string | null;
  category: string;
  advisor_email: string | null;
  advisor_name: string | null;
  name: string | null;
  last_name: string | null;
  /** Para vincular en ONE el mismo lead que llegó por otro canal (teléfono, @username, correo). */
  phone: string | null;
  wa_username: string | null;
  /** BSUID de WhatsApp y DNI: más señales para reconocer a la persona en ONE. */
  whatsapp_user_id: string | null;
  dni: string | null;
  email: string | null;
  stage_slug: string;
  source_label: string | null;
  channel: string | null;
  interest_course: string | null;
  started_at: Date;
  updated_at: Date;
  closed_at: Date | null;
  close_reason: string | null;
  promise_at: Date | null;
  requires_review: boolean;
  /** Último mensaje o gestión de cualquiera de los dos lados. */
  last_interaction_at: Date;
  /** Asignación vigente del asesor (3 días en Por contactar → Para reasignar). */
  assigned_at: Date | null;
  /** Algún chat del ciclo tiene mensajes sin leer. */
  unread: boolean;
}

/** Ciclos abiertos con chat no leído (enlace activo o misma regla de conversación del ciclo). */
export function educationUnreadCyclesQuery() {
  return Prisma.sql`
    -- Parte de los chats no leídos (decenas), no de los ciclos abiertos (miles).
    SELECT c.id, c.contact_id
    FROM conversations v
    JOIN education_lead_conversation_links link ON link.conversation_id = v.id AND link.unlinked_at IS NULL
    JOIN education_lead_cycles c ON c.id = link.cycle_id
    WHERE v.inbox_unread AND c.closed_at IS NULL AND c.area IN ('educacion', 'educacion_ca', 'educacion_ep')
    UNION
    SELECT c.id, c.contact_id
    FROM conversations v
    JOIN contacts owner ON owner.id = v.contact_id
    JOIN education_lead_cycles c ON c.person_id = owner.person_id
    WHERE v.inbox_unread AND c.closed_at IS NULL AND c.area IN ('educacion', 'educacion_ca', 'educacion_ep')
      AND ${cycleConversationSql('c', 'v')}
    ORDER BY id
  `;
}

export function educationQueueSnapshotQuery(after: number, limit: number) {
  return Prisma.sql`
    SELECT c.id, c.contact_id,
      conv.id AS conversation_id,
      wl.phone_number_id AS wa_phone_number_id,
      COALESCE(p.slug, CASE c.area WHEN 'educacion_ca' THEN 'ca' WHEN 'educacion_ep' THEN 'ep' ELSE 'general' END) AS category,
      u.email AS advisor_email,
      NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS advisor_name,
      t.name,
      t.last_name,
      t.phone,
      (SELECT v.wa_username FROM conversations v
       WHERE v.contact_id = c.contact_id AND v.wa_username IS NOT NULL
       ORDER BY v.updated_at DESC LIMIT 1) AS wa_username,
      t.whatsapp_user_id,
      NULLIF(TRIM(t.dni), '') AS dni,
      t.email,
      COALESCE(s.slug, 'por_contactar') AS stage_slug,
      entry.source_label,
      entry.channel,
      COALESCE(
        NULLIF(TRIM(entry.payload->>'curso'), ''),
        NULLIF(TRIM(entry.payload->>'course'), ''),
        NULLIF(TRIM(entry.payload->>'interest_course'), '')
      ) AS interest_course,
      c.started_at,
      c.updated_at,
      c.closed_at,
      c.close_reason,
      c.promise_at,
      c.requires_review,
      c.last_interaction_at,
      c.assigned_at,
      EXISTS (SELECT 1 FROM conversations v WHERE ${cycleConversationSql('c', 'v')} AND v.inbox_unread) AS unread
    FROM education_lead_cycles c
    JOIN contacts t ON t.id = c.contact_id
    LEFT JOIN users u ON u.id = c.assigned_user_id
    LEFT JOIN business_programs p ON p.id = c.program_id
    LEFT JOIN lead_status_definitions s ON s.id = c.lead_status_id
    LEFT JOIN LATERAL (SELECT ${cycleLastConversationSql()} AS id) conv ON TRUE
    LEFT JOIN conversations cv ON cv.id = conv.id
    LEFT JOIN whatsapp_lines wl ON wl.id = cv.whatsapp_line_id
    LEFT JOIN LATERAL (
      SELECT e.source_label, e.channel, o.payload
      FROM education_lead_entries e
      LEFT JOIN contact_origins o ON o.id = e.origin_id
      WHERE e.cycle_id = c.id
      ORDER BY e.occurred_at ASC, e.id ASC
      LIMIT 1
    ) entry ON TRUE
    WHERE c.area IN ('educacion', 'educacion_ca', 'educacion_ep') AND c.id > ${after}
    ORDER BY c.id
    LIMIT ${limit}
  `;
}
