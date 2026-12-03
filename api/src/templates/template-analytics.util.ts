import { Prisma } from '@prisma/client';
import { currentBusinessAccess, lineAccess } from '../business-model/business-access.context';
import type { MetricCard } from '../campaigns/campaign-analytics.util';
import { campaignAudienceSql, campaignLogSegmentAccessSql } from '../campaigns/campaign-segment-access.util';

export type TemplateSummary = {
  kpis: MetricCard[];
};

function fmt(n: number): string {
  return new Intl.NumberFormat('es-PE').format(n);
}

/** Usage of a template by a visible campaign (alias c) or a visible direct send. */
export function templateCampaignAccessSql(): Prisma.Sql {
  const access = currentBusinessAccess();
  if (!access) return Prisma.sql`TRUE`;
  const lines = lineAccess();
  const directLineSql = lines
    ? Prisma.sql`c.whatsapp_line_id IN (${Prisma.join(lines.lineIds.length ? lines.lineIds : [-1])})`
    : Prisma.sql`TRUE`;
  const directSegmentSql = access.segmentInclude?.length || access.segmentExclude.length
    ? Prisma.sql`EXISTS (
        SELECT 1 FROM campaign_logs cl
        WHERE cl.campaign_id = c.id
          AND ${campaignLogSegmentAccessSql('cl', Prisma.raw('c.area'))}
      )`
    : Prisma.sql`TRUE`;
  return Prisma.sql`CASE WHEN c.send_mode = 'direct'
    THEN (${directLineSql} AND ${directSegmentSql})
    ELSE ${campaignAudienceSql(null)}
  END`;
}

export async function fetchTemplateSummary(
  prisma: {
    $queryRaw: <T>(query: Prisma.Sql) => Promise<T>;
  },
  area: string,
): Promise<TemplateSummary> {
  const counts = await prisma.$queryRaw<
    {
      approved: number;
      pending: number;
      rejected: number;
      active: number;
      inactive: number;
      used: number;
      unused: number;
    }[]
  >(Prisma.sql`
    SELECT
      COUNT(*) FILTER (
        WHERE UPPER(TRIM(t.status)) = 'APPROVED'
      )::int AS approved,
      COUNT(*) FILTER (
        WHERE UPPER(TRIM(t.status)) = 'PENDING'
      )::int AS pending,
      COUNT(*) FILTER (
        WHERE UPPER(TRIM(t.status)) = 'REJECTED'
      )::int AS rejected,
      COUNT(*) FILTER (WHERE t.active = true)::int AS active,
      COUNT(*) FILTER (WHERE t.active = false)::int AS inactive,
      COUNT(*) FILTER (
        WHERE EXISTS (
          SELECT 1 FROM campaigns c
          WHERE c.area = t.area
            AND c.template_name = t.name
            AND ${templateCampaignAccessSql()}
        )
      )::int AS used,
      COUNT(*) FILTER (
        WHERE NOT EXISTS (
          SELECT 1 FROM campaigns c
          WHERE c.area = t.area
            AND c.template_name = t.name
            AND ${templateCampaignAccessSql()}
        )
      )::int AS unused
    FROM whatsapp_templates t
    WHERE t.area = ${area}
  `);

  const c = counts[0] ?? {
    approved: 0,
    pending: 0,
    rejected: 0,
    active: 0,
    inactive: 0,
    used: 0,
    unused: 0,
  };

  const kpis: MetricCard[] = [
    {
      label: 'Aprobadas',
      display: fmt(c.approved),
      tone: 'delivered',
      tooltip: 'Click para filtrar',
    },
    {
      label: 'Pendientes',
      display: fmt(c.pending),
      tone: 'ink',
      tooltip: 'Click para filtrar',
    },
    {
      label: 'Rechazadas',
      display: fmt(c.rejected),
      tone: 'problem',
      tooltip: 'Click para filtrar',
    },
    {
      label: 'Activas',
      display: `${fmt(c.active)} / ${fmt(c.inactive)}`,
      tone: 'ink',
      tooltip: 'Activas / inactivas',
    },
    {
      label: 'Usadas / Sin uso',
      display: `${fmt(c.used)} / ${fmt(c.unused)}`,
      tone: 'sent',
      tooltip: 'Con al menos una campaña (por nombre)',
    },
  ];

  return { kpis };
}
