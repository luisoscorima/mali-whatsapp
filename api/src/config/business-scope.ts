import { Prisma } from '@prisma/client';
import { businessReadScope } from './areas';
import {
  chatLineIds,
  currentBusinessAccess,
  lineAccess,
  restrictedAccess,
  type BusinessAccessScope,
  type SegmentAccessRef,
} from '../business-model/business-access.context';
function col(alias: string, name: string): Prisma.Sql {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('Invalid SQL alias');
  return Prisma.raw(`${alias}.${name}`);
}
function values(ids: number[]): Prisma.Sql { return Prisma.join(ids.length ? ids : [-1]); }

/**
 * Filtra por área para ser consistente con la versión SQL (`segmentAccessSql`),
 * que une con `segment_definitions` por área. No tapa una fuga: un contacto solo
 * tiene etiquetas de su propia área y (slug, program_id) es único por área
 * (índices segment_definitions_area_slug_general_uq y
 * segment_definitions_area_program_slug_uq).
 */
function segmentRefWhere(
  businessAreaId: number,
  refs: SegmentAccessRef[],
): Prisma.contact_segmentsWhereInput {
  return {
    OR: refs.map((ref) => ({
      business_area_id: businessAreaId,
      segment_slug: ref.slug,
      program_id: ref.programId,
    })),
  };
}

function segmentAccessSql(
  access: BusinessAccessScope | undefined,
  contactIdSql: Prisma.Sql,
): Prisma.Sql {
  if (!access) return Prisma.sql`TRUE`;
  const includeIds = access.segmentInclude?.map((ref) => ref.id) ?? null;
  const excludeIds = access.segmentExclude.map((ref) => ref.id);
  const parts: Prisma.Sql[] = [];
  if (includeIds?.length) {
    parts.push(Prisma.sql`EXISTS (
      SELECT 1 FROM contact_segments access_cs
      JOIN segment_definitions access_sd
        ON access_sd.area = access_cs.area
       AND access_sd.slug = access_cs.segment_slug
       AND access_sd.program_id IS NOT DISTINCT FROM access_cs.program_id
      WHERE access_cs.contact_id = ${contactIdSql}
        AND access_sd.id IN (${values(includeIds)})
    )`);
  }
  if (excludeIds.length) {
    parts.push(Prisma.sql`NOT EXISTS (
      SELECT 1 FROM contact_segments access_csx
      JOIN segment_definitions access_sdx
        ON access_sdx.area = access_csx.area
       AND access_sdx.slug = access_csx.segment_slug
       AND access_sdx.program_id IS NOT DISTINCT FROM access_csx.program_id
      WHERE access_csx.contact_id = ${contactIdSql}
        AND access_sdx.id IN (${values(excludeIds)})
    )`);
  }
  if (!parts.length) return Prisma.sql`TRUE`;
  return Prisma.sql`(${Prisma.join(parts, ' AND ')})`;
}

/** Contacto tiene al menos uno de los segmentos incluidos / ninguno de los excluidos. */
export function segmentAccessPredicate(contactIdSql: Prisma.Sql): Prisma.Sql {
  return segmentAccessSql(currentBusinessAccess(), contactIdSql);
}

/** Asesor de Educación: el chat es suyo o lleva un ciclo abierto suyo. */
function ownConversationSql(alias: string): Prisma.Sql {
  const own = currentBusinessAccess()?.ownUserId;
  if (!own) return Prisma.sql`TRUE`;
  return Prisma.sql`(${col(alias, 'assigned_user_id')} = ${own} OR ${ownOpenCycleSql(alias, own)})`;
}

function ownOpenCycleSql(alias: string, own: number): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM education_lead_conversation_links own_l
    JOIN education_lead_cycles own_y ON own_y.id = own_l.cycle_id
    WHERE own_l.conversation_id = ${col(alias, 'id')} AND own_l.unlinked_at IS NULL
      AND own_y.closed_at IS NULL AND own_y.assigned_user_id = ${own}
  )`;
}

/** Asesor de Educación: contacto con un chat o ciclo suyo, o recién creado (sin chat ni ciclo de nadie). */
function ownContactSql(contactIdSql: Prisma.Sql): Prisma.Sql {
  const own = currentBusinessAccess()?.ownUserId;
  if (!own) return Prisma.sql`TRUE`;
  return Prisma.sql`(
    EXISTS (SELECT 1 FROM conversations own_c WHERE own_c.contact_id = ${contactIdSql} AND own_c.assigned_user_id = ${own})
    OR EXISTS (SELECT 1 FROM education_lead_cycles own_y WHERE own_y.contact_id = ${contactIdSql} AND own_y.assigned_user_id = ${own})
    OR (
      NOT EXISTS (SELECT 1 FROM conversations own_c WHERE own_c.contact_id = ${contactIdSql})
      AND NOT EXISTS (SELECT 1 FROM education_lead_cycles own_y WHERE own_y.contact_id = ${contactIdSql})
    )
  )`;
}

const ownOpenCycleWhere = (own: number): Prisma.conversationsWhereInput => ({
  education_lead_links: { some: { unlinked_at: null, cycle: { closed_at: null, assigned_user_id: own } } },
});

function ownConversationWhere(own: number): Prisma.conversationsWhereInput {
  return { OR: [{ assigned_user_id: own }, ownOpenCycleWhere(own)] };
}

/** Equipo que dejó: termina sus ciclos abiertos en esas líneas. El chat de un ciclo cerrado ya no cuenta. */
function exitAccess(): { own: number; lineIds: number[] } | undefined {
  const access = currentBusinessAccess();
  return access?.ownUserId && access.exitLineIds?.length
    ? { own: access.ownUserId, lineIds: access.exitLineIds }
    : undefined;
}

function exitConversationSql(alias: string): Prisma.Sql {
  const exit = exitAccess();
  if (!exit) return Prisma.sql`FALSE`;
  return Prisma.sql`(${col(alias, 'whatsapp_line_id')} IN (${values(exit.lineIds)}) AND ${ownOpenCycleSql(alias, exit.own)})`;
}

/** Chats de sus ciclos en promesa, pago o venta, aunque no atienda la línea. */
function keptConversationSql(alias: string): Prisma.Sql {
  const ids = currentBusinessAccess()?.keptConversationIds;
  return ids?.length ? Prisma.sql`${col(alias, 'id')} IN (${values(ids)})` : Prisma.sql`FALSE`;
}

function ownContactWhere(own: number): Prisma.contactsWhereInput {
  return {
    OR: [
      { conversations: { some: { assigned_user_id: own } } },
      { education_lead_cycles: { some: { assigned_user_id: own } } },
      { conversations: { none: {} }, education_lead_cycles: { none: {} } },
    ],
  };
}

export function segmentAccessContactWhere(onlyOwn = true): Prisma.contactsWhereInput | undefined {
  const access = currentBusinessAccess();
  if (!access) return undefined;
  const and: Prisma.contactsWhereInput[] = [];
  if (onlyOwn && access.ownUserId) and.push(ownContactWhere(access.ownUserId));
  if (access.segmentInclude?.length) {
    and.push({ contact_segments: { some: segmentRefWhere(access.businessAreaId, access.segmentInclude) } });
  }
  if (access.segmentExclude.length) {
    and.push({
      NOT: { contact_segments: { some: segmentRefWhere(access.businessAreaId, access.segmentExclude) } },
    });
  }
  if (!and.length) return undefined;
  return and.length === 1 ? and[0] : { AND: and };
}

export function conversationAccessPredicate(alias: string): Prisma.Sql {
  const access = lineAccess();
  const lineSql = access
    ? Prisma.sql`(${col(alias, 'whatsapp_line_id')} IN (${values(access.lineIds)}) OR ${exitConversationSql(alias)} OR ${keptConversationSql(alias)})`
    : Prisma.sql`TRUE`;
  const segmentSql = segmentAccessPredicate(col(alias, 'contact_id'));
  return Prisma.sql`(${lineSql} AND ${segmentSql} AND ${ownConversationSql(alias)})`;
}

export function generalContactPredicate(alias: string): Prisma.Sql {
  const id = col(alias, 'id');
  return Prisma.sql`(
    EXISTS (SELECT 1 FROM contact_segments cs_g WHERE cs_g.contact_id = ${id} AND cs_g.program_id IS NULL)
    OR EXISTS (SELECT 1 FROM contact_attributes ca_g WHERE ca_g.contact_id = ${id} AND ca_g.program_id IS NULL)
    OR (
      NOT EXISTS (SELECT 1 FROM contact_segments cs_ng WHERE cs_ng.contact_id = ${id} AND cs_ng.program_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM contact_attributes ca_ng WHERE ca_ng.contact_id = ${id} AND ca_ng.program_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM contact_programs cp_ng WHERE cp_ng.contact_id = ${id})
    )
  )`;
}

const generalContactWhere: Prisma.contactsWhereInput = {
  OR: [
    { contact_segments: { some: { program_id: null } } },
    { contact_attributes: { some: { program_id: null } } },
    {
      contact_segments: { none: { program_id: { not: null } } },
      contact_attributes: { none: { program_id: { not: null } } },
      contact_programs: { none: {} },
    },
  ],
};

export function contactAccessPredicate(alias: string): Prisma.Sql {
  const access = restrictedAccess();
  const segmentSql = Prisma.sql`(${segmentAccessPredicate(col(alias, 'id'))} AND ${ownContactSql(col(alias, 'id'))})`;
  if (!access) {
    return segmentSql;
  }
  const general = access.categorySlugs?.includes('general')
    ? Prisma.sql`OR ${generalContactPredicate(alias)}`
    : Prisma.empty;
  return Prisma.sql`(
    (
      EXISTS (SELECT 1 FROM contact_programs access_cp WHERE access_cp.contact_id=${col(alias,'id')} AND access_cp.program_id IN (${values(access.programIds)}))
      OR EXISTS (SELECT 1 FROM conversations access_c WHERE access_c.contact_id=${col(alias,'id')} AND access_c.whatsapp_line_id IN (${values(chatLineIds(access))}))
      ${general}
    )
    AND ${segmentSql}
  )`;
}
export function contactAccessWhere(): Prisma.contactsWhereInput {
  const access = restrictedAccess();
  const segmentWhere = segmentAccessContactWhere();
  const base: Prisma.contactsWhereInput | undefined = access
    ? {
        business_area_id: access.businessAreaId,
        OR: [
          { contact_programs: { some: { program_id: { in: access.programIds } } } },
          { conversations: { some: { whatsapp_line_id: { in: chatLineIds(access) } } } },
          ...(access.categorySlugs?.includes('general') ? [generalContactWhere] : []),
        ],
      }
    : undefined;
  if (base && segmentWhere) return { AND: [base, segmentWhere] };
  return base ?? segmentWhere ?? {};
}
export function conversationCategoryPredicate(alias: string, slugs: string[]): Prisma.Sql {
  const selected = [...new Set(slugs.map((slug) => slug.trim().toLowerCase()).filter((slug) => /^[a-z0-9_]+$/.test(slug)))];
  if (!selected.length) return Prisma.sql`FALSE`;
  const parts: Prisma.Sql[] = [];
  if (selected.includes('general')) {
    parts.push(Prisma.sql`(
      (
        ${col(alias, 'whatsapp_line_id')} IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM whatsapp_lines cat_l
          WHERE cat_l.id = ${col(alias, 'whatsapp_line_id')}
            AND cat_l.program_id IS NULL
            AND (cat_l.program_key IS NULL OR BTRIM(cat_l.program_key) = '')
        )
      )
      OR (
        ${col(alias, 'whatsapp_line_id')} IS NULL
        AND ${col(alias, 'area')} NOT LIKE ${'educacion_%'}
      )
    )`);
  }
  const programs = selected.filter((slug) => slug !== 'general');
  if (programs.length) {
    // Fuente de verdad: categoría actual de la línea. Alias histórico solo sin línea.
    const aliases = programs.map((slug) => `educacion_${slug}`);
    parts.push(Prisma.sql`(
      EXISTS (
        SELECT 1 FROM whatsapp_lines cat_l
        LEFT JOIN business_programs cat_p ON cat_p.id = cat_l.program_id
        WHERE cat_l.id = ${col(alias, 'whatsapp_line_id')}
          AND (cat_p.slug IN (${Prisma.join(programs)}) OR cat_l.program_key IN (${Prisma.join(programs)}))
      )
      OR (
        ${col(alias, 'whatsapp_line_id')} IS NULL
        AND ${col(alias, 'area')} IN (${Prisma.join(aliases)})
      )
    )`);
  }
  return Prisma.sql`(${Prisma.join(parts, ' OR ')})`;
}

/** Línea de WhatsApp de las categorías elegidas. General es la línea sin programa. */
export function lineCategoryPredicate(alias: string, slugs: string[]): Prisma.Sql {
  const selected = [...new Set(slugs.map((slug) => slug.trim().toLowerCase()).filter((slug) => /^[a-z0-9_]+$/.test(slug)))];
  if (!selected.length) return Prisma.sql`FALSE`;
  const programId = col(alias, 'program_id');
  const programKey = col(alias, 'program_key');
  const parts: Prisma.Sql[] = [];
  if (selected.includes('general')) {
    parts.push(Prisma.sql`(
      ${programId} IS NULL
      AND (${programKey} IS NULL OR BTRIM(${programKey}) = '')
    )`);
  }
  const programs = selected.filter((slug) => slug !== 'general');
  if (programs.length) {
    parts.push(Prisma.sql`(
      EXISTS (
        SELECT 1 FROM business_programs line_cat_p
        WHERE line_cat_p.id = ${programId}
          AND line_cat_p.slug IN (${Prisma.join(programs)})
      )
      OR ${programKey} IN (${Prisma.join(programs)})
    )`);
  }
  if (!parts.length) return Prisma.sql`FALSE`;
  return Prisma.sql`(${Prisma.join(parts, ' OR ')})`;
}

export function inboxConversationPredicate(alias: string, area: string, categories: string[] | null): Prisma.Sql {
  if (!categories) return conversationAreaPredicate(alias, area);
  const scope = businessReadScope(area);
  // Sin filtro llegan todas sus categorías: entonces también salen los del equipo que dejó y los de sus ventas en curso.
  const all = currentBusinessAccess()?.categorySlugs?.every((slug) => categories.includes(slug));
  return Prisma.sql`(
    ${col(alias, 'area')} IN (${Prisma.join(scope.areas)})
    AND (${conversationCategoryPredicate(alias, categories)} OR ${all ? Prisma.sql`${exitConversationSql(alias)} OR ${keptConversationSql(alias)}` : Prisma.sql`FALSE`})
    AND ${conversationAccessPredicate(alias)}
  )`;
}

export function conversationAreaPredicate(alias: string, area: string): Prisma.Sql {
  const scope = businessReadScope(area);
  const family = Prisma.sql`${col(alias,'area')} IN (${Prisma.join(scope.areas)})`;
  const program = scope.program ? Prisma.sql`(
    ${col(alias,'area')} = ${area}
    OR EXISTS (
      SELECT 1 FROM whatsapp_lines scope_l
      LEFT JOIN business_programs scope_p ON scope_p.id = scope_l.program_id
      WHERE scope_l.id = ${col(alias,'whatsapp_line_id')}
        AND (scope_p.slug = ${scope.program} OR scope_l.program_key = ${scope.program})
    )
  )` : Prisma.sql`TRUE`;
  return Prisma.sql`(${family} AND ${program} AND ${conversationAccessPredicate(alias)})`;
}
export function contactAreaPredicate(alias: string, area: string): Prisma.Sql {
  const scope = businessReadScope(area);
  const program = scope.program ? Prisma.sql`(${col(alias,'area')}=${area} OR EXISTS (
    SELECT 1 FROM contact_programs scope_cp JOIN business_programs scope_p ON scope_p.id=scope_cp.program_id
    WHERE scope_cp.contact_id=${col(alias,'id')} AND scope_p.slug=${scope.program}
  ))` : Prisma.sql`TRUE`;
  return Prisma.sql`(${col(alias,'area')} IN (${Prisma.join(scope.areas)}) AND ${program} AND ${contactAccessPredicate(alias)})`;
}

/** Read family for Educación: solo área canónica (residuales ca/ep absorbidos). */
function readAreasFor(area: string): string[] {
  const scope = businessReadScope(area);
  if (scope.canonicalArea !== 'educacion') return scope.areas;
  return [...new Set([...scope.areas, 'educacion'])];
}

/** Prisma `where` for rows whose `area` is in the read family (educacion + ca/ep). */
export function areaFamilyWhere(area: string): { area: { in: string[] } } {
  return { area: { in: readAreasFor(area) } };
}

/** SQL `alias.area IN (...)` for the same family. */
export function areaFamilySql(alias: string, area: string): Prisma.Sql {
  return Prisma.sql`${col(alias, 'area')} IN (${Prisma.join(readAreasFor(area))})`;
}
export function conversationAccessWhere(): Prisma.conversationsWhereInput {
  const access = lineAccess();
  const own = currentBusinessAccess()?.ownUserId;
  const segmentWhere = segmentAccessContactWhere(false);
  const exit = exitAccess();
  const kept = access?.keptConversationIds ?? [];
  // Sin claves OR: quien llama mezcla este filtro con el suyo.
  const where: Prisma.conversationsWhereInput = access && !exit && !kept.length
    ? { whatsapp_line_id: { in: access.lineIds } }
    : {};
  if (segmentWhere) {
    if (currentBusinessAccess()?.segmentInclude?.length) {
      where.contacts = { is: segmentWhere };
    } else {
      where.AND = [{ OR: [{ contact_id: null }, { contacts: { is: segmentWhere } }] }];
    }
  }
  if (own) where.AND = [...((where.AND as Prisma.conversationsWhereInput[]) ?? []), ownConversationWhere(own)];
  if (access && (exit || kept.length)) where.AND = [...((where.AND as Prisma.conversationsWhereInput[]) ?? []), { OR: [
    { whatsapp_line_id: { in: access.lineIds } },
    ...(exit ? [{ whatsapp_line_id: { in: exit.lineIds }, ...ownOpenCycleWhere(exit.own) }] : []),
    ...(kept.length ? [{ id: { in: kept } }] : []),
  ] }];
  return where;
}

export function visibleConversationWhere(area: string, id: number): Prisma.conversationsWhereInput {
  const scope = businessReadScope(area);
  return {
    id,
    area: { in: scope.areas },
    ...conversationAccessWhere(),
    ...(scope.canonicalArea !== 'educacion' && scope.program
      ? {
          OR: [
            { area },
            { whatsapp_line: { program: { slug: scope.program } } },
            { whatsapp_line: { program_key: scope.program } },
          ],
        }
      : {}),
  };
}
