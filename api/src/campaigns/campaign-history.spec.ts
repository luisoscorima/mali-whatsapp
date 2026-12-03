import { PGlite } from '@electric-sql/pglite';
import type { Prisma } from '@prisma/client';
import {
  businessAccessContext,
  type BusinessAccessScope,
} from '../business-model/business-access.context';
import { CampaignsService } from './campaigns.service';

describe('historial de campañas', () => {
  let db: PGlite;
  const service = new CampaignsService(
    {
      $queryRaw: async <T>(query: Prisma.Sql): Promise<T> =>
        (await db.query(query.text, query.values)).rows as T,
    } as never,
    {} as never,
    {} as never,
    {} as never,
  );

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      SET TIME ZONE 'America/Lima';
      CREATE TABLE business_programs (id int PRIMARY KEY, slug text);
      CREATE TABLE whatsapp_lines (
        id int PRIMARY KEY, business_area_id int, program_id int, program_key text,
        label text, display_phone_number text, active boolean
      );
      CREATE TABLE campaigns (
        id int PRIMARY KEY, business_area_id int DEFAULT 1, area text DEFAULT 'educacion',
        campaign_payload jsonb, segment text, whatsapp_line_id int,
        template_name text DEFAULT 'invitation', message_text text DEFAULT 'Invitación',
        status text DEFAULT 'sent', total_recipients int DEFAULT 5, send_mode text DEFAULT 'mass',
        created_at timestamp, scheduled_at timestamptz
      );
      CREATE TABLE campaign_logs (
        id int PRIMARY KEY, campaign_id int REFERENCES campaigns(id),
        contact_id int, phone text, status text, created_at timestamp
      );
      CREATE TABLE contacts (id int PRIMARY KEY, area text, phone text);
      CREATE TABLE segment_definitions (
        id int PRIMARY KEY, business_area_id int, area text, slug text, program_id int
      );
      CREATE TABLE contact_segments (contact_id int, area text, segment_slug text, program_id int);

      INSERT INTO business_programs VALUES (1, 'ca'), (2, 'ep');
      INSERT INTO whatsapp_lines VALUES
        (10, 1, 1, null, 'Cursos CA', '101', true),
        (11, 1, 1, null, 'Anterior CA', '102', false),
        (12, 1, 2, null, 'EP', '103', true),
        (13, 1, 2, null, 'EP sin campañas', '104', true),
        (14, 1, 1, null, 'CA sin campañas', '105', true),
        (20, 2, null, null, 'Otro ámbito', '201', true);
      INSERT INTO segment_definitions VALUES
        (100, 1, 'educacion', 'rema_ca_17nov', 1),
        (101, 1, 'educacion', 'rema_ca_17nov', 2);
      INSERT INTO contacts VALUES (1, 'educacion', '491'), (2, 'educacion', '492');
      INSERT INTO contact_segments VALUES
        (1, 'educacion', 'rema_ca_17nov', 1), (2, 'educacion', 'rema_ca_17nov', 2);

      INSERT INTO campaigns (
        id, campaign_payload, segment, whatsapp_line_id, send_mode, created_at, scheduled_at
      ) VALUES
        (682, '{}', 'anterior, rema_ca_17nov', 10, 'mass', '2026-10-29', '2026-10-31 19:00-05'),
        (683, '{"segments":["rema_ca_17nov","nuevos"],"categories":["ca"]}',
          'resumen_viejo', 10, 'mass', '2026-12-01', '2026-12-02 00:00Z'),
        (685, '{}', 'rema_ca_17nov', 10, 'direct', '2026-11-17', null),
        (686, '{}', 'rema_ca_17nov', 12, 'mass', '2026-11-17', null),
        (687, '{}', 'rema_ca_17nov', 11, 'mass', '2026-11-17', null),
        (688, '{"segments":["otro"]}', 'rema_ca_17nov', 10, 'mass', '2026-11-17', null),
        (689, '{}', 'rema_ca_17nov_extra', 10, 'mass', '2026-11-17', null),
        (690, '{}', 'otros_interesados', 10, 'mass', '2026-11-01 00:00:00', null),
        (691, '{}', 'rema_ca_17nov', 10, 'mass', '2026-11-17', '2026-11-18 00:00Z'),
        (692, '{}', 'rema_ca_17nov', 10, 'mass', '2026-10-31 23:59:59', null);
      INSERT INTO campaigns (id, business_area_id, area, segment, whatsapp_line_id, created_at)
        VALUES (693, 2, 'pam', 'rema_ca_17nov', 20, '2026-11-17');
      INSERT INTO campaigns (id, segment, whatsapp_line_id, created_at)
        SELECT id, 'recientes', 10, '2026-12-05' FROM generate_series(700, 929) AS id;
      INSERT INTO campaign_logs VALUES
        (1, 683, 1, '491', 'failed', '2026-10-30'),
        (2, 683, 1, '491', 'delivered', '2026-11-30 23:59:59'),
        (3, 691, 1, '491', 'delivered', '2026-12-01 00:00:00'),
        (4, 683, 2, '492', 'sent', '2026-10-25');
    `);
  }, 30_000);

  afterAll(async () => {
    await db?.close();
  });

  it('aplica mes y categoría antes del límite histórico de 200', async () => {
    const recent = await service.list('educacion', undefined, ['ca']);
    expect(recent).toHaveLength(200);
    expect(recent.some(({ id }) => id === 682)).toBe(false);
    const campaigns = await service.list('educacion', '2026-11', ['ca']);
    expect(campaigns.map(({ id }) => id)).toEqual([690, 689, 688, 687, 685, 682]);
    expect(campaigns.find(({ id }) => id === 682)?.scheduled_at)
      .toBe('2026-11-01T00:00:00.000Z');
  });

  it('combina filtros y devuelve el total y páginas deterministas, incluso fuera de rango', async () => {
    const filters = {
      month: '2026-11', categories: ['ca'], segments: ['rema_ca_17nov', 'otros_interesados'],
      mode: 'mass' as const, lineId: 10, pageSize: 1,
    };
    const first = await service.listHistory('educacion', { ...filters, page: 1 });
    const second = await service.listHistory('educacion', { ...filters, page: 2 });
    const empty = await service.listHistory('educacion', { ...filters, page: 4 });
    expect(first).toMatchObject({ total: 2, page: 1, pageSize: 1, items: [{ id: 690 }] });
    expect(second).toMatchObject({ total: 2, page: 2, pageSize: 1, items: [{ id: 682 }] });
    expect(empty).toEqual({ total: 2, page: 4, pageSize: 1, items: [] });
  });

  it('con ACL usa el último log visible de cada teléfono para resolver el mes y el envío', async () => {
    const access: BusinessAccessScope = {
      canonicalArea: 'educacion',
      businessAreaId: 1,
      categorySlugs: ['ca'],
      mode: 'restricted',
      lineMode: 'restricted',
      lineIds: [10, 11],
      programIds: [1],
      segmentInclude: [{ id: 100, slug: 'rema_ca_17nov', programId: 1 }],
      segmentExclude: [],
    };
    const page = await businessAccessContext.run(access, () => service.listHistory('educacion', {
      month: '2026-11', categories: ['ca'], segments: ['rema_ca_17nov'], mode: 'mass',
      lineId: 10, page: 1, pageSize: 10,
    }));
    expect(page.total).toBe(2);
    expect(page.items.map(({ id }) => id)).toEqual([683, 682]);
    expect(page.items[0]).toMatchObject({
      first_send_at: '2026-11-30T23:59:59.000Z',
      log_count: 1,
      delivered_count: 1,
    });
  });

  it('ofrece líneas usadas en campañas visibles, incluidas las inactivas del historial', async () => {
    const lines = await service.listHistoryLines('educacion', ['ca']);
    expect(lines.map(({ id }) => id).sort((a, b) => a - b)).toEqual([10, 11]);
  });
});
