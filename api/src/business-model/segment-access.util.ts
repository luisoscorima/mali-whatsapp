import { Prisma } from '@prisma/client';
import { currentBusinessAccess } from './business-access.context';

export function hasSegmentIncludeAcl(): boolean {
  return Boolean(currentBusinessAccess()?.segmentInclude?.length);
}

/** Con segmentos incluidos, "sin segmento" deja de ser visible. */
export function segmentNoneAllowedByAccess(): boolean {
  return !hasSegmentIncludeAcl();
}

/** Recorta catálogo de segmentos al ACL del usuario. */
export function filterSegmentsByAccess<T extends { id: number }>(items: T[]): T[] {
  const access = currentBusinessAccess();
  if (!access) return items;
  const include = access.segmentInclude;
  const exclude = new Set(access.segmentExclude.map((ref) => ref.id));
  let next = items;
  if (include?.length) {
    const allowed = new Set(include.map((ref) => ref.id));
    next = next.filter((item) => allowed.has(item.id));
  }
  if (exclude.size) {
    next = next.filter((item) => !exclude.has(item.id));
  }
  return next;
}

/** true si el slug/program del contacto es visible bajo el ACL actual. */
export function contactSegmentsAllowedByAccess(
  contactSegmentIds: number[],
): boolean {
  const access = currentBusinessAccess();
  if (!access) return true;
  const include = access.segmentInclude;
  const exclude = new Set(access.segmentExclude.map((ref) => ref.id));
  if (include?.length) {
    const allowed = new Set(include.map((ref) => ref.id));
    if (!contactSegmentIds.some((id) => allowed.has(id))) return false;
  }
  if (exclude.size && contactSegmentIds.some((id) => exclude.has(id))) {
    return false;
  }
  return true;
}

function hasSegmentAclLists(): boolean {
  const access = currentBusinessAccess();
  return Boolean(
    access &&
      (access.segmentInclude?.length || access.segmentExclude.length),
  );
}

/**
 * Filtro "el contacto tiene alguno de estos segmentos" (reportes).
 * Con ACL de segmentos solo cuentan las definiciones concedidas, resueltas por
 * (slug, categoría): el mismo slug puede existir en dos categorías con permisos
 * distintos, y conceder uno no concede el otro. Si ninguna definición pedida
 * está concedida, no hay resultados.
 */
export function contactHasGrantedSegmentSql(
  contactIdSql: Prisma.Sql,
  slugs: string[],
): Prisma.Sql {
  if (!hasSegmentAclLists()) {
    return Prisma.sql`EXISTS (
      SELECT 1 FROM contact_segments csf
      WHERE csf.contact_id = ${contactIdSql}
        AND csf.segment_slug = ANY(${slugs}::varchar[])
    )`;
  }
  return Prisma.sql`EXISTS (
    SELECT 1 FROM contact_segments csf
    JOIN segment_definitions sdf
      ON sdf.area = csf.area
     AND sdf.slug = csf.segment_slug
     AND sdf.program_id IS NOT DISTINCT FROM csf.program_id
    WHERE csf.contact_id = ${contactIdSql}
      AND csf.segment_slug = ANY(${slugs}::varchar[])
      AND ${segmentDefinitionAccessSql('sdf')}
  )`;
}

function sqlIdList(ids: number[]): string {
  return ids.filter((id) => Number.isInteger(id) && id > 0).join(',') || '-1';
}

/**
 * Filtro SQL sobre `segment_definitions` (alias).
 * Vacío de ACL → TRUE.
 */
export function segmentDefinitionAccessSql(alias = 'sd'): Prisma.Sql {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) return Prisma.sql`FALSE`;
  const access = currentBusinessAccess();
  if (!access) return Prisma.sql`TRUE`;
  const idCol = Prisma.raw(`${alias}.id`);
  const parts: Prisma.Sql[] = [];
  if (access.segmentInclude?.length) {
    parts.push(
      Prisma.sql`${idCol} IN (${Prisma.join(
        access.segmentInclude.map((ref) => ref.id),
      )})`,
    );
  }
  if (access.segmentExclude.length) {
    parts.push(
      Prisma.sql`${idCol} NOT IN (${Prisma.join(
        access.segmentExclude.map((ref) => ref.id),
      )})`,
    );
  }
  if (!parts.length) return Prisma.sql`TRUE`;
  return Prisma.sql`(${Prisma.join(parts, ' AND ')})`;
}

/**
 * Fragmento AND para bitácoras raw (`$queryRawUnsafe`).
 * `contactIdExpr` es SQL que resuelve a contacts.id (p. ej. `(meta->>'contact_id')::int`).
 */
export function auditContactSegmentAccessSql(contactIdExpr: string): string {
  const access = currentBusinessAccess();
  if (!access) return '';
  const includeIds = access.segmentInclude?.map((ref) => ref.id) ?? null;
  const excludeIds = access.segmentExclude.map((ref) => ref.id);
  const parts: string[] = [];
  if (includeIds?.length) {
    parts.push(`EXISTS (
      SELECT 1 FROM contact_segments access_cs
      JOIN segment_definitions access_sd
        ON access_sd.area = access_cs.area
       AND access_sd.slug = access_cs.segment_slug
       AND access_sd.program_id IS NOT DISTINCT FROM access_cs.program_id
      WHERE access_cs.contact_id = (${contactIdExpr})
        AND access_sd.id IN (${sqlIdList(includeIds)})
    )`);
  }
  if (excludeIds.length) {
    parts.push(`NOT EXISTS (
      SELECT 1 FROM contact_segments access_csx
      JOIN segment_definitions access_sdx
        ON access_sdx.area = access_csx.area
       AND access_sdx.slug = access_csx.segment_slug
       AND access_sdx.program_id IS NOT DISTINCT FROM access_csx.program_id
      WHERE access_csx.contact_id = (${contactIdExpr})
        AND access_sdx.id IN (${sqlIdList(excludeIds)})
    )`);
  }
  if (!parts.length) return '';
  return ` AND (${parts.join(' AND ')})`;
}

/**
 * Bitácora de conversación: el contacto de la conversación del meta debe pasar el ACL.
 */
export function auditConversationSegmentAccessSql(): string {
  const access = currentBusinessAccess();
  if (
    !access ||
    ((!access.segmentInclude || !access.segmentInclude.length) &&
      !access.segmentExclude.length)
  ) {
    return '';
  }
  const contactExpr = `(
    SELECT conv.contact_id FROM conversations conv
    WHERE conv.id = CASE
      WHEN (meta->>'conversation_id') ~ '^[0-9]+$' THEN (meta->>'conversation_id')::int
      ELSE NULL
    END
  )`;
  return auditContactSegmentAccessSql(contactExpr);
}

/** Bitácora de cambio de segmento: solo contactos visibles bajo el ACL. */
export function auditSegmentChangeAccessSql(): string {
  return auditContactSegmentAccessSql(
    `CASE WHEN (meta->>'contact_id') ~ '^[0-9]+$' THEN (meta->>'contact_id')::int ELSE NULL END`,
  );
}
