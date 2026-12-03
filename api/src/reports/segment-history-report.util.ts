import { formatExportDate } from '../campaigns/campaign-format.util';
import { exportFilenameDateStamp } from '../campaigns/campaign-format.util';
import * as XLSX from 'xlsx';
import type { BusinessArea } from '../config/areas';
import { REPORT_SOURCE_HEADERS, reportExportSourceCells, type ReportSource } from './report-export-source.util';
import { auditCreatedDateSql } from './audit-log-query.util';
import { resolveReportDateRange } from './report-date-range.util';
import { currentBusinessAccess } from '../business-model/business-access.context';
import {
  auditSegmentChangeAccessSql,
  filterSegmentsByAccess,
} from '../business-model/segment-access.util';
import {
  auditSegmentCategorySql,
  parseCategorySlugs,
} from '../config/category-scope';

export const SEGMENT_HISTORY_HEADERS = [
  'Fecha',
  'Contacto ID',
  'Número',
  'Nombre',
  'Apellido',
  'DNI',
  'Email',
  'Agregados',
  'Quitados',
  'Segmentos Resultantes',
  'Actor',
] as const;

export type SegmentHistoryRow = ReportSource & {
  id: string;
  created_at: string;
  created_display: string;
  contact_id: number | null;
  phone: string;
  name: string;
  last_name: string;
  dni: string;
  email: string;
  added: string;
  removed: string;
  segments: string;
  actor_email: string;
};

function readMeta(meta: unknown): Record<string, unknown> {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
  return meta as Record<string, unknown>;
}

function listField(
  meta: Record<string, unknown>,
  key: string,
  allowedSlugs?: ReadonlySet<string>,
): string {
  const v = meta[key];
  if (allowedSlugs) {
    const entries = Array.isArray(v) ? v : String(v ?? '').split(',');
    return entries.map((item) => String(item).trim()).filter((slug) => allowedSlugs.has(slug)).join(', ');
  }
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean).join(', ');
  return String(v ?? '').trim();
}

export async function fetchSegmentHistoryReport(
  prisma: {
    $queryRawUnsafe: <T>(query: string, ...params: unknown[]) => Promise<T>;
    contacts: {
      findMany: (args: unknown) => Promise<
        {
          id: number;
          phone: string | null;
          name: string;
          last_name: string;
          dni: string | null;
          email: string | null;
        }[]
      >;
    };
  },
  area: string,
  query: Record<string, string | undefined>,
  opts: { limit: number; offset?: number },
): Promise<{ total: number; rows: SegmentHistoryRow[]; from: string; to: string }> {
  const { from, to } = resolveReportDateRange(query.from, query.to);
  const dateExpr = auditCreatedDateSql();
  const categories = parseCategorySlugs(
    (query as { category?: string | string[] }).category,
  );
  const whereSql = `WHERE area = $1
    AND event_type = $2
    AND ${dateExpr} >= $3::date
    AND ${dateExpr} <= $4::date${auditSegmentCategorySql(categories)}${auditSegmentChangeAccessSql()}`;
  const params: unknown[] = [area, 'contact.segment_change', from, to];

  const countRows = await prisma.$queryRawUnsafe<{ c: number }[]>(
    `SELECT COUNT(*)::int AS c FROM audit_logs ${whereSql}`,
    ...params,
  );
  const total = Number(countRows[0]?.c || 0);

  const listParams = [...params, opts.limit, opts.offset ?? 0];
  const rows = await prisma.$queryRawUnsafe<
    {
      id: bigint | number;
      created_at: Date;
      actor_email: string | null;
      meta: unknown;
      category?: string | null;
      category_label?: string | null;
    }[]
  >(
    `SELECT id, created_at, actor_email, meta,
       CASE
         WHEN meta ? 'program_id' AND NULLIF(meta->>'program_id', '') IS NULL THEN 'general'
         WHEN (meta->>'program_id') ~ '^[0-9]+$' THEN (
           SELECT bp.slug FROM business_programs bp
           WHERE bp.id = (meta->>'program_id')::int
         )
         ELSE NULLIF(meta->>'category', '')
       END AS category,
       CASE
         WHEN meta ? 'program_id' AND NULLIF(meta->>'program_id', '') IS NULL THEN 'General'
         WHEN (meta->>'program_id') ~ '^[0-9]+$' THEN (
           SELECT COALESCE(NULLIF(BTRIM(bp.label), ''), UPPER(bp.slug))
           FROM business_programs bp
           WHERE bp.id = (meta->>'program_id')::int
         )
         ELSE NULL
       END AS category_label
     FROM audit_logs ${whereSql}
     ORDER BY created_at DESC, id DESC
     LIMIT $5 OFFSET $6`,
    ...listParams,
  );

  const contactIds = new Set<number>();
  for (const row of rows) {
    const cid = Number(readMeta(row.meta).contact_id);
    if (Number.isFinite(cid) && cid > 0) contactIds.add(cid);
  }
  const contacts =
    contactIds.size > 0
      ? await prisma.contacts.findMany({
          where: { id: { in: [...contactIds] } },
          select: {
            id: true,
            phone: true,
            name: true,
            last_name: true,
            dni: true,
            email: true,
          },
        })
      : [];
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const access = currentBusinessAccess();
  const hasSegmentRestriction = Boolean(access?.segmentInclude?.length || access?.segmentExclude.length);
  const allowedByCategory = new Map<string, Set<string>>();
  const allowedWithoutCategory = new Set<string>();
  if (rows.length && hasSegmentRestriction) {
    const definitions = await prisma.$queryRawUnsafe<
      { id: number; slug: string; category: string }[]
    >(
      `SELECT sd.id, sd.slug, COALESCE(bp.slug, 'general') AS category
       FROM segment_definitions sd
       LEFT JOIN business_programs bp ON bp.id = sd.program_id
       WHERE sd.area = $1`,
      area,
    );
    const allowedDefinitions = filterSegmentsByAccess(definitions);
    const allowedIds = new Set(allowedDefinitions.map((definition) => definition.id));
    const hiddenSlugs = new Set(
      definitions.filter((definition) => !allowedIds.has(definition.id)).map((definition) => definition.slug),
    );
    for (const definition of allowedDefinitions) {
      const allowed = allowedByCategory.get(definition.category) ?? new Set<string>();
      allowed.add(definition.slug);
      allowedByCategory.set(definition.category, allowed);
      if (!hiddenSlugs.has(definition.slug)) allowedWithoutCategory.add(definition.slug);
    }
  }
  const emptySlugs = new Set<string>();

  return {
    total,
    from,
    to,
    rows: rows.map((row) => {
      const meta = readMeta(row.meta);
      const contactId = Number(meta.contact_id);
      const contact =
        Number.isFinite(contactId) && contactId > 0 ? byId.get(contactId) : undefined;
      const phone =
        String(meta.phone ?? '').trim() || contact?.phone || '';
      const allowedSlugs = hasSegmentRestriction
        ? row.category
          ? allowedByCategory.get(row.category) ?? emptySlugs
          : allowedWithoutCategory
        : undefined;
      return {
        category: row.category,
        category_label: row.category_label,
        whatsapp_line: '',
        id: String(row.id),
        created_at: new Date(row.created_at).toISOString(),
        created_display: formatExportDate(row.created_at) || '—',
        contact_id: Number.isFinite(contactId) && contactId > 0 ? contactId : null,
        phone,
        name: contact?.name || '',
        last_name: contact?.last_name || '',
        dni: contact?.dni || '',
        email: contact?.email || '',
        added: listField(meta, 'added', allowedSlugs),
        removed: listField(meta, 'removed', allowedSlugs),
        segments: listField(meta, 'segments', allowedSlugs),
        actor_email: String(row.actor_email ?? '').trim(),
      };
    }),
  };
}

export function buildSegmentHistoryXlsxBuffer(
  rows: SegmentHistoryRow[],
  area: BusinessArea,
): Buffer {
  const aoa: string[][] = [
    [...REPORT_SOURCE_HEADERS, ...SEGMENT_HISTORY_HEADERS],
    ...rows.map((r) => [
      ...reportExportSourceCells(area, r),
      r.created_display,
      r.contact_id != null ? String(r.contact_id) : '',
      r.phone,
      r.name,
      r.last_name,
      r.dni,
      r.email,
      r.added,
      r.removed,
      r.segments,
      r.actor_email,
    ]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 24 }, { wch: 24 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Hist. segmentos');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function segmentHistoryExportFilename(area: string): string {
  const part = String(area || 'area')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .slice(0, 40);
  return `hist-segmentos-${part}-${exportFilenameDateStamp()}.xlsx`;
}
