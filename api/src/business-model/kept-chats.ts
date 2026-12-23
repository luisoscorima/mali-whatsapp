import type { PrismaService } from '../prisma/prisma.service';
import type { BusinessAccessScope } from './business-access.context';

/** Etapas en las que MALI ONE deja el lead con su asesor aunque no atienda la línea de su chat principal. */
export const KEPT_STAGES = ['promesa_de_compra', 'pago_reportado', 'venta_exitosa'];

type KeptChats = Pick<BusinessAccessScope, 'keptConversationIds' | 'keptLineIds' | 'keptCategorySlugs'>;

/**
 * Chats de sus propios ciclos abiertos, o de sus ventas, que están en líneas fuera de su acceso (el cliente también
 * escribió por otra línea): abre esos chats, no la línea. La venta deja de contar cuando el chat pasa a un ciclo nuevo o
 * a otro asesor.
 */
export async function keptChats(
  prisma: Pick<PrismaService, '$queryRaw'>, userId: number, scope: BusinessAccessScope,
): Promise<KeptChats> {
  if (scope.lineMode !== 'restricted') return {};
  // El LATERAL con LIMIT busca cada chat por id: con un JOIN normal, Postgres lee toda la tabla en cada petición.
  // En las líneas del equipo que dejó (`exitLineIds`) ya abre sus ciclos abiertos: no se repiten aquí.
  const rows = await prisma.$queryRaw<Array<{ id: number; line_id: number; category: string }>>`
    SELECT r.id, v.line_id, r.category
    FROM (
      SELECT k.conversation_id AS id, k.linked_at, y.closed_at, s.slug = ANY(${KEPT_STAGES}) AS kept,
        COALESCE(p.slug, 'general') AS category
      FROM education_lead_cycles y
      JOIN education_lead_conversation_links k ON k.cycle_id = y.id
      LEFT JOIN business_programs p ON p.id = y.program_id
      LEFT JOIN lead_status_definitions s ON s.id = y.lead_status_id
      WHERE CASE WHEN y.closed_at IS NULL
        THEN y.assigned_user_id = ${userId} AND k.unlinked_at IS NULL
        ELSE s.slug = 'venta_exitosa' END
    ) r
    CROSS JOIN LATERAL (
      SELECT c.whatsapp_line_id AS line_id, c.assigned_user_id FROM conversations c WHERE c.id = r.id LIMIT 1
    ) v
    WHERE v.line_id <> ALL(${scope.lineIds}::int[])
      AND CASE WHEN r.closed_at IS NULL
        THEN r.kept OR v.line_id <> ALL(${scope.exitLineIds ?? []}::int[])
        ELSE v.assigned_user_id = ${userId} AND NOT EXISTS (
          SELECT 1 FROM education_lead_conversation_links n WHERE n.conversation_id = r.id AND n.linked_at > r.linked_at)
      END`;
  if (!rows.length) return {};
  return {
    keptConversationIds: [...new Set(rows.map((row) => row.id))],
    keptLineIds: [...new Set(rows.map((row) => row.line_id))],
    keptCategorySlugs: [...new Set(rows.map((row) => row.category))],
  };
}
