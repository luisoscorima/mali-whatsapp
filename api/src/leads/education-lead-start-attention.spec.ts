import { EducationLeadWorkflowService } from './education-lead-workflow.service';

/** «Iniciar ciclo» después de responder: ONE debe recibir quién respondió primero. */
describe('startAttention', () => {
  it('avisa a ONE qué asesor ya respondió', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE TABLE commercial_channel_outbox (event_id text UNIQUE, event_type text, payload jsonb, occurred_at timestamptz);
        CREATE TABLE contacts (id int, person_id int);
        CREATE TABLE users (id int, email text);
        CREATE TABLE whatsapp_lines (id int, program_id int);
        CREATE TABLE conversations (id int, contact_id int, business_area_id int, whatsapp_line_id int);
        CREATE TABLE education_lead_cycles (id int, person_id int, program_id int, closed_at timestamptz);
        CREATE TABLE chat_messages (conversation_id int, wa_message_id text, direction text, message_type text,
          is_ai boolean, raw_payload jsonb, created_at timestamptz);
        INSERT INTO contacts VALUES (10, 100);
        INSERT INTO users VALUES (6, 'Asesora@Example.test'), (7, 'otra@example.test');
        INSERT INTO whatsapp_lines VALUES (1, 1), (2, 2);
        INSERT INTO conversations VALUES (50, 10, 3, 1), (51, 10, 3, 2);
        INSERT INTO education_lead_cycles VALUES (1, 100, 1, now() - interval '2 hours'), (2, 100, 1, NULL);
        INSERT INTO chat_messages
        SELECT v.c, 'm', v.d, v.t, v.ai, jsonb_build_object('_mali_sender', jsonb_build_object('user_id', v.u)), now() - v.ago
        FROM (VALUES
          (50, 'outbound', 'text', false, 7, interval '3 hours'),        -- ciclo anterior
          (50, 'outbound', 'campaign', false, 7, interval '50 minutes'),
          (50, 'outbound', 'text', true, 7, interval '45 minutes'),      -- bot
          (51, 'outbound', 'text', false, 7, interval '40 minutes'),     -- otro programa
          (50, 'inbound', 'text', false, NULL, interval '30 minutes'),
          (50, 'outbound', 'text', false, 6, interval '5 seconds'),
          (50, 'outbound', 'text', false, 7, interval '1 second')
        ) v(c, d, t, ai, u, ago);`);
      const table = (value: unknown) => ({
        findFirst: async () => value,
        findUnique: async () => value,
        create: async () => value,
        update: async () => value,
      });
      const tx = {
        $executeRaw: async (sql: TemplateStringsArray, ...values: unknown[]) =>
          sql.join('').includes('commercial_channel_outbox')
            ? db.query(sql.reduce((text, part, index) => `${text}$${index}${part}`), values)
            : 0,
        contacts: table({ id: 10, person_id: 100, business_area_id: 3 }),
        conversations: table({ contact_id: 10, whatsapp_line_id: 1, whatsapp_line: { program_id: 1 } }),
        business_programs: table({ slug: 'ca' }),
        education_lead_cycles: { ...table({ id: 2 }), findFirst: async () => null },
        lead_status_definitions: table({ id: 1 }),
        education_lead_alerts: table({}),
        education_lead_conversation_links: table({}),
        audit_logs: table({}),
      };
      const service = Object.create(EducationLeadWorkflowService.prototype);
      Object.assign(service, {
        areas: () => undefined,
        isAttentionV1Enabled: async () => true,
        prisma: { $transaction: (run: (client: unknown) => unknown) => run(tx) },
      });
      const start = () => service.startAttention({ contactId: 10, area: 'educacion', conversationId: 50 });
      await start();
      await start();
      const { rows } = await db.query<{ event_id: string; payload: Record<string, unknown> }>(
        'SELECT * FROM commercial_channel_outbox',
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].event_id).toMatch(/^wa-touch-2-\d{8}-w-6$/);
      expect(rows[0].payload).toMatchObject({
        waCycleId: 2, conversationId: 50, massive: false, actorEmail: 'asesora@example.test',
      });
    } finally {
      await db.close();
    }
  }, 60000);
});
