import { Prisma } from '@prisma/client';
import { currentBusinessAccess } from '../business-model/business-access.context';
import { segmentAccessPredicate } from '../config/business-scope';
import { applyCategoryGrant, recordLineCategorySql } from '../config/category-scope';

/*
 * ACL de segmentos sobre campañas. Todo se resuelve por id de
 * `segment_definitions`, nunca por slug suelto: el mismo slug puede existir en
 * dos categorías con permisos distintos.
 *
 * Los fragmentos usan el alias `c` para `campaigns`.
 */

/** Audiencia: el payload manda; si no, `segment` guarda "a, b" en las multisegmento. */
const AUDIENCE_SQL = Prisma.sql`COALESCE(
  CASE WHEN jsonb_typeof(c.campaign_payload->'segments') = 'array'
    THEN NULLIF(c.campaign_payload->'segments', '[]'::jsonb)
  END,
  to_jsonb(regexp_split_to_array(NULLIF(BTRIM(c.segment), ''), '[[:space:]]*,[[:space:]]*')),
  '[]'::jsonb
)`;

export function campaignSegmentFilterSql(segments: string[]): Prisma.Sql {
  if (!segments.length) return Prisma.sql`TRUE`;
  return Prisma.sql`EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(${AUDIENCE_SQL}) AS requested_segment(slug)
    WHERE LOWER(BTRIM(requested_segment.slug)) = ANY(${segments}::text[])
  )`;
}

/**
 * La definición `acl_sd` está entre las que la campaña apuntó. Misma regla que
 * el envío (`buildRecipientQuery`): con `campaign_payload.categories`, solo
 * definiciones de esas categorías; sin ellas (campañas anteriores), el envío
 * tomó todas las definiciones con ese slug, así que vale cualquier categoría.
 * Usar aquí la categoría de la línea escondería campañas que sí escribieron a
 * los contactos del usuario (en prod, campañas en línea General llegaron a
 * contactos "prueba" de CA y de EP). Los totales ya se filtran por contacto.
 */
const DEFINITION_IN_CAMPAIGN_CATEGORY_SQL = Prisma.sql`(
  CASE
    WHEN jsonb_typeof(c.campaign_payload->'categories') = 'array'
      AND jsonb_array_length(c.campaign_payload->'categories') > 0
    THEN COALESCE(acl_sp.slug, 'general') IN (
      SELECT jsonb_array_elements_text(c.campaign_payload->'categories')
    )
    ELSE TRUE
  END
)`;

const AUDIENCE_DEFINITIONS_SQL = Prisma.sql`
  FROM jsonb_array_elements_text(${AUDIENCE_SQL}) AS seg(slug)
  LEFT JOIN LATERAL (
    SELECT acl_sd.id FROM segment_definitions acl_sd
    LEFT JOIN business_programs acl_sp ON acl_sp.id = acl_sd.program_id
    WHERE acl_sd.business_area_id = c.business_area_id
      AND acl_sd.slug = seg.slug
      AND ${DEFINITION_IN_CAMPAIGN_CATEGORY_SQL}
  ) AS definition ON TRUE
`;

/**
 * Campañas cuya audiencia intersecta el ACL de segmentos del usuario.
 * - include: al menos un segmento de la audiencia está concedido.
 * - exclude: se oculta solo si toda la audiencia está excluida.
 */
export function campaignSegmentAccessSql(): Prisma.Sql {
  const access = currentBusinessAccess();
  if (!access) return Prisma.sql`TRUE`;
  const includeIds = access.segmentInclude?.map((ref) => ref.id) ?? [];
  const excludeIds = access.segmentExclude.map((ref) => ref.id);
  const notExcluded = excludeIds.length
    ? Prisma.sql`definition.id NOT IN (${Prisma.join(excludeIds)})`
    : Prisma.sql`TRUE`;
  if (includeIds.length) {
    return Prisma.sql`EXISTS (
      SELECT 1 ${AUDIENCE_DEFINITIONS_SQL}
      WHERE definition.id IN (${Prisma.join(includeIds)}) AND ${notExcluded}
    )`;
  }
  if (excludeIds.length) {
    // Un slug histórico puede haber quedado sin definición en el catálogo.
    return Prisma.sql`(
      jsonb_array_length(${AUDIENCE_SQL}) = 0
      OR EXISTS (
        SELECT 1 ${AUDIENCE_DEFINITIONS_SQL}
        WHERE definition.id IS NULL OR ${notExcluded}
      )
    )`;
  }
  return Prisma.sql`TRUE`;
}

/** Visibilidad por categoría y por definición de segmento de la audiencia. */
export function campaignAudienceSql(categories: string[] | null): Prisma.Sql {
  categories = applyCategoryGrant(categories);
  const categorySql = !categories
    ? Prisma.sql`TRUE`
    : !categories.length
      ? Prisma.sql`FALSE`
      : Prisma.sql`(
    CASE
      WHEN jsonb_typeof(c.campaign_payload->'categories') = 'array'
        AND jsonb_array_length(c.campaign_payload->'categories') > 0
      THEN EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(c.campaign_payload->'categories') AS audience(slug)
        WHERE audience.slug IN (${Prisma.join(categories)})
      )
      ELSE ${recordLineCategorySql('c', categories)}
    END
  )`;
  return Prisma.sql`(${categorySql} AND ${campaignSegmentAccessSql()})`;
}

function campaignLogContactFields(logAlias: string, campaignArea: Prisma.Sql) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(logAlias)) throw new Error('Invalid SQL alias');
  const contactId = Prisma.raw(`${logAlias}.contact_id`);
  const phone = Prisma.raw(`${logAlias}.phone`);
  // Repite el predicado del índice parcial contacts_area_phone_uq para que
  // Postgres lo use; sin él recorre todos los contactos del área por cada log.
  const contactByPhone = Prisma.sql`(
    SELECT acl_ct.id FROM contacts acl_ct
    WHERE acl_ct.area = ${campaignArea}
      AND acl_ct.phone = ${phone}
      AND acl_ct.phone IS NOT NULL
      AND acl_ct.phone <> ''
    LIMIT 1
  )`;
  return { contactId, contactByPhone };
}

export function campaignLogContactIdSql(logAlias: string, campaignArea: Prisma.Sql): Prisma.Sql {
  const { contactId, contactByPhone } = campaignLogContactFields(logAlias, campaignArea);
  return Prisma.sql`COALESCE(${contactId}, ${contactByPhone})`;
}

/** Filtra los registros de campañas por el contacto que los originó. */
export function campaignLogSegmentAccessSql(
  logAlias: string,
  campaignArea: Prisma.Sql,
): Prisma.Sql {
  const { contactId, contactByPhone } = campaignLogContactFields(logAlias, campaignArea);
  const access = currentBusinessAccess();
  if (!access?.segmentInclude?.length && !access?.segmentExclude.length) {
    return Prisma.sql`TRUE`;
  }
  // CASE y no COALESCE: con COALESCE el planner convierte el EXISTS en un
  // semi-join que evalúa la expresión por cada par log × contacto (minutos con
  // 50k logs). Dentro de un CASE se evalúa una vez por log, por índice.
  return Prisma.sql`(CASE
    WHEN ${contactId} IS NOT NULL THEN ${segmentAccessPredicate(contactId)}
    ELSE ${segmentAccessPredicate(contactByPhone)}
  END)`;
}
