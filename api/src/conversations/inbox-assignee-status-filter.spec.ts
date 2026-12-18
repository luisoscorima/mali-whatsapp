import { PGlite } from '@electric-sql/pglite';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { buildConversationSegmentSql, parseInboxIdFilter } from './inbox-query.util';

describe('bandeja: incluir o excluir asesores y estados', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE TABLE whatsapp_lines(id int, program_id int);
      CREATE TABLE contacts(id int, area text, person_id int, lead_status_id int);
      CREATE TABLE conversations(id int, contact_id int, whatsapp_line_id int, area text, assigned_user_id int);
      CREATE TABLE education_lead_cycles(id int, person_id int, program_id int, area text, lead_status_id int, closed_at timestamptz, started_at timestamptz);
      INSERT INTO whatsapp_lines VALUES(1,10),(2,20);
      -- Educación: el estado sale del ciclo abierto del programa de la línea; otras áreas, del contacto.
      INSERT INTO contacts VALUES(1,'educacion',100,99),(2,'educacion',200,NULL),(3,'pam',NULL,7);
      INSERT INTO education_lead_cycles VALUES
        (1,100,10,'educacion',5,NULL,now()),(2,100,20,'educacion',6,NULL,now()),(3,200,10,'educacion',5,now(),now());
      INSERT INTO conversations VALUES(1,1,1,'educacion',11),(2,1,2,'educacion',12),(3,2,1,'educacion',NULL),(4,3,NULL,'pam',11);
    `);
  }, 30000);
  afterAll(async () => {
    await db?.close();
  });

  async function ids(assignee: [string[], string[]], status: [string[], string[]]) {
    const sql = Prisma.sql`SELECT c.id FROM conversations c LEFT JOIN contacts ct ON ct.id = c.contact_id
      WHERE TRUE ${buildConversationSegmentSql({
        slugs: [], includeNone: false,
        assignees: parseInboxIdFilter(...assignee), statuses: parseInboxIdFilter(...status),
      })} ORDER BY c.id`;
    return (await db.query<{ id: number }>(sql.text, sql.values)).rows.map((row) => row.id);
  }

  it.each([
    [[['11'], []], [[], []], [1, 4]],
    [[[], ['11']], [[], []], [2, 3]],
    [[['0'], []], [[], []], [3]],
    [[[], ['0']], [[], []], [1, 2, 4]],
    [[[], []], [['5'], []], [1]],
    [[[], []], [['0'], []], [3]],
    [[[], []], [[], ['5', '0']], [2, 4]],
    [[['11', '12'], []], [[], ['6']], [1, 4]],
  ])('asesor %j y estado %j', async (assignee, status, expected) => {
    expect(await ids(assignee as [string[], string[]], status as [string[], string[]])).toEqual(expected);
  });

  it('un id en incluir y excluir queda incluido; sin filtros no filtra', () => {
    expect(parseInboxIdFilter(['3,4'], ['4', '5'])).toEqual({ include: [3, 4], exclude: [5] });
    expect(parseInboxIdFilter(undefined, [])).toBeUndefined();
  });

  it('rechaza ids inválidos', () => {
    expect(() => parseInboxIdFilter(['x'], undefined)).toThrow(BadRequestException);
    expect(() => parseInboxIdFilter(undefined, ['-1'])).toThrow(BadRequestException);
  });
});
