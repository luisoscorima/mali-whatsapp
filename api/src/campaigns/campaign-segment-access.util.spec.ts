import { PGlite } from '@electric-sql/pglite';
import { Prisma } from '@prisma/client';
import {
  businessAccessContext,
  type BusinessAccessScope,
  type SegmentAccessRef,
} from '../business-model/business-access.context';
import {
  campaignLogSegmentAccessSql,
  campaignSegmentAccessSql,
} from './campaign-segment-access.util';
import { buildCampaignDetailAnalytics } from './campaign-analytics.util';
import { CampaignsService } from './campaigns.service';

// Mismo slug en dos categorías: 'prueba' de CA (id 10) y de EP (id 11).
const pruebaCa: SegmentAccessRef = { id: 10, slug: 'prueba', programId: 1 };
const pruebaEp: SegmentAccessRef = { id: 11, slug: 'prueba', programId: 2 };

function scope(partial: {
  segmentInclude?: SegmentAccessRef[] | null;
  segmentExclude?: SegmentAccessRef[];
}): BusinessAccessScope {
  return {
    businessAreaId: 1,
    canonicalArea: 'educacion',
    mode: 'restricted',
    lineMode: 'restricted',
    programIds: [1, 2],
    lineIds: [],
    categorySlugs: ['ca', 'ep'],
    segmentInclude: partial.segmentInclude ?? null,
    segmentExclude: partial.segmentExclude ?? [],
  };
}

function withAccess<T>(access: BusinessAccessScope | undefined, fn: () => T): T {
  return businessAccessContext.run(access, fn);
}

describe('ACL de segmentos en campañas', () => {
  describe('visibilidad de la campaña', () => {
    it('sin scope o sin ACL de segmentos no recorta', () => {
      for (const access of [undefined, scope({})]) {
        expect(withAccess(access, campaignSegmentAccessSql).text).toBe('TRUE');
      }
    });

    it('include: resuelve el slug por id y categoría de la campaña, no por slug', () => {
      const sql = withAccess(
        scope({ segmentInclude: [pruebaCa] }),
        campaignSegmentAccessSql,
      );
      // El id concedido es el único valor: el slug 'prueba' nunca se compara suelto.
      expect(sql.values).toEqual([10]);
      expect(sql.text).not.toMatch(/seg\.slug IN/);
      expect(sql.text).toContain('acl_sd.slug = seg.slug');
      expect(sql.text).toContain('acl_sd.business_area_id = c.business_area_id');
      expect(sql.text).toContain("c.campaign_payload->'categories'");
      // Sin categories en el payload, como el envío: cualquier categoría del slug.
      expect(sql.text).toMatch(/ELSE TRUE\s+END/);
      expect(sql.text).not.toContain('whatsapp_lines');
      expect(sql.text).toMatch(/definition\.id IN \(\$1\)/);
      expect(sql.text).not.toContain('NOT EXISTS');
    });

    it('exclude: oculta solo si toda la audiencia resuelve a excluidos', () => {
      const sql = withAccess(
        scope({ segmentExclude: [pruebaEp] }),
        campaignSegmentAccessSql,
      );
      expect(sql.values).toEqual([11]);
      expect(sql.text).toContain('jsonb_array_length(');
      expect(sql.text).toMatch(/WHERE definition\.id IS NULL OR definition\.id NOT IN \(\$1\)/);
    });

    it('include + exclude van unidos con AND', () => {
      const sql = withAccess(
        scope({ segmentInclude: [pruebaCa], segmentExclude: [pruebaEp] }),
        campaignSegmentAccessSql,
      );
      expect(sql.values).toEqual([10, 11]);
      expect(sql.text).toMatch(/definition\.id IN \(\$1\) AND definition\.id NOT IN \(\$2\)/);
    });

    it('conserva campañas históricas y mixtas si una definición del mismo slug sigue permitida', async () => {
      const db = new PGlite();
      try {
        await db.exec(`
          CREATE TABLE business_programs (id int PRIMARY KEY, slug text);
          CREATE TABLE segment_definitions (id int, business_area_id int, slug text, program_id int);
          INSERT INTO business_programs VALUES (1, 'ca'), (2, 'ep');
          INSERT INTO segment_definitions VALUES (10, 1, 'prueba', 1), (11, 1, 'prueba', 2);
          CREATE TABLE campaigns (id int, business_area_id int, segment text, campaign_payload jsonb);
          INSERT INTO campaigns VALUES
            (1, 1, 'prueba', '{}'),
            (2, 1, 'prueba', '{"categories":["ca","ep"]}'),
            (3, 1, 'prueba', '{"categories":["ep"]}'),
            (4, 1, 'retirado', '{}');
        `);
        async function visibleCampaignIds(access: BusinessAccessScope) {
          const query = withAccess(access, () => Prisma.sql`
            SELECT id FROM campaigns c WHERE ${campaignSegmentAccessSql()} ORDER BY id
          `);
          const { rows } = await db.query<{ id: number }>(query.text, query.values);
          return rows.map(({ id }) => id);
        }
        await expect(visibleCampaignIds(scope({ segmentExclude: [pruebaEp] })))
          .resolves.toEqual([1, 2, 4]);
        await expect(visibleCampaignIds(scope({ segmentInclude: [pruebaCa], segmentExclude: [pruebaEp] })))
          .resolves.toEqual([1, 2]);
        await expect(visibleCampaignIds(scope({ segmentExclude: [pruebaCa, pruebaEp] })))
          .resolves.toEqual([4]);
      } finally {
        await db.close();
      }
    }, 30_000);
  });

  describe('totales por log', () => {
    it('sin ACL de segmentos no añade nada', () => {
      for (const access of [undefined, scope({})]) {
        expect(
          withAccess(access, () => campaignLogSegmentAccessSql('cl', Prisma.raw('cx.area'))).text,
        ).toBe('TRUE');
      }
    });

    it('con ACL filtra por el contacto del log, o por teléfono si no lo trae', () => {
      const sql = withAccess(scope({ segmentInclude: [pruebaCa] }), () =>
        campaignLogSegmentAccessSql('cl', Prisma.raw('cx.area')),
      );
      // CASE (no COALESCE) para que se evalúe una vez por log y por índice.
      expect(sql.text).toMatch(/CASE\s+WHEN cl\.contact_id IS NOT NULL THEN/);
      expect(sql.text).not.toContain('COALESCE(cl.contact_id');
      expect(sql.text).toContain('access_cs.contact_id = cl.contact_id');
      // Repite el predicado del índice parcial contacts_area_phone_uq.
      expect(sql.text).toContain('acl_ct.area = cx.area');
      expect(sql.text).toContain('acl_ct.phone = cl.phone');
      expect(sql.text).toContain("acl_ct.phone <> ''");
      expect(sql.values).toEqual([10, 10]);
    });

    it('rechaza alias que no son identificadores', () => {
      expect(() => campaignLogSegmentAccessSql('cl; DROP', Prisma.raw('cx.area'))).toThrow(
        'Invalid SQL alias',
      );
    });

    it('usa los registros visibles para porcentajes y conserva el total planificado', async () => {
      const row = {
        id: 1,
        total_recipients: 100,
        log_count: 5,
        salida_ok: 4,
        failed_count: 1,
        delivered_count: 4,
        created_at: new Date('2026-12-01T12:00:00Z'),
        cost_amount: 40,
        cost_currency: 'USD',
        campaign_payload: { templateSnapshot: { category: 'marketing' } },
      };
      const service = new CampaignsService({
        $queryRaw: jest.fn().mockResolvedValue([row]),
      } as never, {} as never, {} as never, {} as never);

      await expect(service.list('educacion')).resolves.toEqual([
        expect.objectContaining({ total_recipients: 100, sent_percent: 4, sent_ratio: '4/100' }),
      ]);
      await withAccess(scope({ segmentInclude: [pruebaCa] }), async () => {
        await expect(service.list('educacion')).resolves.toEqual([
          expect.objectContaining({ total_recipients: 100, sent_percent: 80, sent_ratio: '4/5' }),
        ]);
        const summary = await service.getSummary('educacion');
        expect(summary.results.map(({ display }) => display)).toEqual(['5 (100%)', '4 (80%)', '1 (20%)']);
        expect(summary.business[0].display).toMatch(/40\.00 USD/);
        expect(summary.business[1].display).toBe('Aún sin datos');
      });

      const detail = buildCampaignDetailAnalytics(row,
        { logCount: 5, sentOnly: 0, deliveredOnly: 4, read: 0, failed: 1 }, [], undefined, true);
      expect(detail.globalResult.map(({ display }) => display)).toEqual(['5 (100%)', '4 (80%)', '1 (20%)']);
      expect(detail.cost.amountDisplay).toMatch(/40\.00 USD/);
      expect(detail.cost.perDeliveredDisplay).toBe('Aún sin datos');
    });
  });
});
