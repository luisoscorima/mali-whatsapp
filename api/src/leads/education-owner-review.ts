import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { cycleConversationSql } from './education-lead-lifecycle.util';

/** La misma lectura sirve para el listado y para comprobar la revisión bajo el lock del contacto. */
export async function ownerReview(db: Prisma.TransactionClient, ids: number[]) {
  if (!ids.length) return [];
  const rows = await db.$queryRaw<Array<{
    id: number; contact: number; program: string; owner: string | null; assigned: Date | null;
    updated: Date; flagged: boolean; stage: string; claim: Date | null; claimant: string | null;
    reply: Date | null; sender: string | null; participants: string[]; unknown: boolean;
  }>>`
    WITH cycles AS (
      SELECT c.* FROM education_lead_cycles c WHERE c.id = ANY(${ids}::int[])
        AND c.closed_at IS NULL AND c.area IN ('educacion','educacion_ep','educacion_ca')
    ), chats AS (
      SELECT c.id, v.id chat, v.assigned_user_id, c.started_at FROM cycles c
      JOIN conversations v ON ${cycleConversationSql('c', 'v')}
      UNION
      SELECT c.id,v.id,v.assigned_user_id,c.started_at FROM cycles c
      JOIN education_lead_conversation_links l ON l.cycle_id=c.id
      JOIN conversations v ON v.id=l.conversation_id
    ), activity AS (
      SELECT x.id AS cycle_id, m.id AS message_id, m.created_at AS at_time,
        m.raw_payload->'_mali_sender'->>'user_id' AS author,
        EXISTS (SELECT 1 FROM education_lead_conversation_links l
          WHERE l.cycle_id=x.id AND l.conversation_id=x.chat AND m.created_at>=l.linked_at
          AND (l.unlinked_at IS NULL OR m.created_at<l.unlinked_at)) AS linked
      FROM chats x JOIN chat_messages m ON m.conversation_id=x.chat AND m.created_at>=x.started_at
        AND m.direction='outbound' AND NOT m.is_ai AND m.message_type!='campaign'
    ), claims AS (
      SELECT DISTINCT ON (a.meta->>'cycle_id') a.meta->>'cycle_id' cycle, a.created_at, u.email
      FROM audit_logs a LEFT JOIN users u ON u.id::text=a.meta->>'assigned_user_id'
      WHERE a.event_type='education.lead.claim_reserved' AND a.meta->>'cycle_id' IN (SELECT id::text FROM cycles)
      ORDER BY a.meta->>'cycle_id',a.created_at DESC,a.id DESC
    )
    SELECT c.id,c.contact_id contact,coalesce(p.slug,'general') program,lower(u.email) AS owner,
      c.assigned_at assigned,c.updated_at updated,c.requires_review flagged,s.slug stage,
      h.created_at claim,lower(h.email) claimant,last_msg.at_time reply,lower(last_msg.email) sender,
      ARRAY(SELECT DISTINCT lower(a.email) FROM users a WHERE a.id IN
        (SELECT assigned_user_id FROM chats WHERE id=c.id) OR a.id::text IN
        (SELECT author FROM activity WHERE cycle_id=c.id) ORDER BY 1) participants,
      EXISTS(SELECT 1 FROM activity m WHERE m.cycle_id=c.id AND NOT EXISTS
        (SELECT 1 FROM users author WHERE author.id::text=m.author)) AS unknown
    FROM cycles c LEFT JOIN business_programs p ON p.id=c.program_id
    LEFT JOIN users u ON u.id=c.assigned_user_id
    LEFT JOIN lead_status_definitions s ON s.id=c.lead_status_id
    LEFT JOIN claims h ON h.cycle=c.id::text
    LEFT JOIN LATERAL (SELECT m.at_time,a.email FROM activity m JOIN users a ON a.id::text=m.author
      WHERE m.cycle_id=c.id AND m.linked ORDER BY m.at_time DESC,m.message_id DESC LIMIT 1) last_msg ON true
    ORDER BY c.id`;
  return rows.map(row => ({ ...row, version: createHash('sha256').update(JSON.stringify(row)).digest('hex') }));
}
