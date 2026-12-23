import type { PrismaService } from '../prisma/prisma.service';
import type { BusinessAccessScope } from './business-access.context';

/** Etapas en las que el lead se queda con su asesor aunque no atienda la línea por la que escribe el cliente. */
export const KEPT_STAGES = ['promesa_de_compra', 'pago_reportado', 'venta_exitosa'];

type KeptChats = Pick<BusinessAccessScope, 'keptConversationIds' | 'keptLineIds' | 'keptCategorySlugs'>;

/**
 * Chats de sus propios ciclos en promesa, pago reportado o venta que están en líneas fuera de su acceso: abre esos
 * chats, no la línea. La venta deja de contar cuando el chat pasa a un ciclo nuevo o a otro asesor.
 */
export async function keptChats(
  prisma: Pick<PrismaService, '$queryRaw'>, userId: number, scope: BusinessAccessScope,
): Promise<KeptChats> {
  if (scope.lineMode !== 'restricted') return {};
  // El LATERAL con LIMIT busca cada chat por id: con un JOIN normal, Postgres lee toda la tabla en cada petición.
  const rows = await prisma.$queryRaw<Array<{ id: number; line_id: number; category: string }>>`
    SELECT k.conversation_id AS id, v.line_id, COALESCE(p.slug, 'general') AS category
    FROM education_lead_cycles y
    JOIN lead_status_definitions s ON s.id = y.lead_status_id AND s.slug = ANY(${KEPT_STAGES})
    JOIN education_lead_conversation_links k ON k.cycle_id = y.id
    CROSS JOIN LATERAL (
      SELECT c.whatsapp_line_id AS line_id, c.assigned_user_id FROM conversations c WHERE c.id = k.conversation_id LIMIT 1
    ) v
    LEFT JOIN business_programs p ON p.id = y.program_id
    WHERE v.line_id <> ALL(${scope.lineIds}::int[])
      AND CASE WHEN y.closed_at IS NULL
        THEN k.unlinked_at IS NULL AND y.assigned_user_id = ${userId}
        ELSE s.slug = 'venta_exitosa' AND v.assigned_user_id = ${userId} AND NOT EXISTS (
          SELECT 1 FROM education_lead_conversation_links n
          WHERE n.conversation_id = k.conversation_id AND n.linked_at > k.linked_at)
      END`;
  if (!rows.length) return {};
  return {
    keptConversationIds: [...new Set(rows.map((row) => row.id))],
    keptLineIds: [...new Set(rows.map((row) => row.line_id))],
    keptCategorySlugs: [...new Set(rows.map((row) => row.category))],
  };
}
