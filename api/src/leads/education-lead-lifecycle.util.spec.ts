import {
  endLeadConversationLinks,
  projectLeadAssignee,
  withLeadCreateSavepoint,
} from './education-lead-lifecycle.util';
import { Prisma } from '@prisma/client';

describe('education-lead-lifecycle.util', () => {
  it('projects assignee only within the lead category SQL', async () => {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    await projectLeadAssignee(tx as never, 9, 22, new Date('2026-10-29T00:00:00Z'));
    const sql = tx.$executeRaw.mock.calls[0][0].join('?');
    expect(sql).toContain('UPDATE conversations c');
    expect(sql).toContain('line.program_id IS NOT DISTINCT FROM lead.program_id');
    expect(sql).toContain('ct.person_id = lead.person_id');
  });

  it('dos líneas de CA comparten titular sin cambiar EP, otra persona ni un ciclo cerrado', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE TABLE contacts(id int, person_id int);
        CREATE TABLE whatsapp_lines(id int, business_area_id int, program_id int);
        CREATE TABLE conversations(id int, contact_id int, business_area_id int, whatsapp_line_id int,
          assigned_user_id int, assigned_at timestamptz, updated_at timestamptz);
        CREATE TABLE education_lead_cycles(id int, person_id int, business_area_id int, program_id int, closed_at timestamptz);
        INSERT INTO contacts VALUES (1,5),(2,5),(3,6);
        INSERT INTO whatsapp_lines VALUES (11,1,1),(12,1,1),(13,1,2);
        INSERT INTO education_lead_cycles VALUES (1,5,1,1,null),(2,5,1,2,now());
        INSERT INTO conversations VALUES (1,1,1,11,4),(2,2,1,12,4),(3,1,1,13,7),(4,3,1,11,8);
      `);
      const tx = { $executeRaw: async (strings: TemplateStringsArray, ...args: unknown[]) => {
        const sql = Prisma.sql(strings, ...args);
        return (await db.query(sql.text, sql.values)).affectedRows;
      } };
      const owners = async () => (await db.query<{ owner: number | null }>(
        'SELECT assigned_user_id AS owner FROM conversations ORDER BY id')).rows.map(row => row.owner);
      await projectLeadAssignee(tx as never, 1, 9, new Date());
      await projectLeadAssignee(tx as never, 2, 9, new Date());
      expect(await owners()).toEqual([9, 9, 7, 8]);
      await projectLeadAssignee(tx as never, 1, null, new Date());
      expect(await owners()).toEqual([null, null, 7, 8]);
    } finally { await db.close(); }
  }, 30000);

  it('ends live conversation links without deleting history', async () => {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(2) };
    const at = new Date('2026-10-29T12:00:00Z');
    await endLeadConversationLinks(tx as never, 9, at);
    const sql = tx.$executeRaw.mock.calls[0][0].join('?');
    expect(sql).toContain('SET unlinked_at = GREATEST(linked_at');
    expect(sql).toContain('unlinked_at IS NULL');
    expect(sql).not.toContain('DELETE');
  });

  it('rolls back to savepoint so the outer transaction can continue after P2002', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(undefined),
    };
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique', {
      code: 'P2002',
      clientVersion: 'test',
    });
    await expect(
      withLeadCreateSavepoint(tx as never, async () => {
        throw p2002;
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    const sqls = tx.$executeRaw.mock.calls.map(([sql]) => sql.join('?'));
    expect(sqls[0]).toContain('SAVEPOINT lead_cycle_create');
    expect(sqls[1]).toContain('ROLLBACK TO SAVEPOINT lead_cycle_create');
    expect(sqls[2]).toContain('RELEASE SAVEPOINT lead_cycle_create');
  });
});
