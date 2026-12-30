import { PGlite } from '@electric-sql/pglite';
import { Prisma } from '@prisma/client';
import {
  buildLineFilterSql,
  buildWindowMaxFilterSql,
  parseInboxLineFilter,
  parseInboxWindowMaxFilter,
} from './inbox-query.util';

describe('bandeja: ventana (restante o vencida) y líneas', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE TABLE conversations(id int, last_user_message_at timestamptz, whatsapp_line_id int);
      INSERT INTO conversations VALUES
        (1, now() - interval '1 hour', 10), (2, now() - interval '23 hours', 20), (3, now() - interval '25 hours', 30), (4, NULL, NULL);
    `);
  }, 30000);
  afterAll(async () => {
    await db?.close();
  });

  async function ids(raw?: string, line?: string | string[]) {
    const sql = Prisma.sql`SELECT c.id FROM conversations c WHERE TRUE ${buildWindowMaxFilterSql(parseInboxWindowMaxFilter(raw))}
      ${buildLineFilterSql(parseInboxLineFilter(line))} ORDER BY c.id`;
    const { rows } = await db.query<{ id: number }>(sql.text, sql.values);
    return rows.map((row) => row.id);
  }

  it('0 trae solo las vencidas; vacío no filtra', async () => {
    expect(await ids('0')).toEqual([3]);
    expect(await ids('2')).toEqual([2]);
    expect(await ids('24')).toEqual([1, 2]);
    for (const empty of [undefined, '', ' ', 'x']) expect(await ids(empty)).toEqual([1, 2, 3, 4]);
  });

  it('una o varias líneas; lo inválido no filtra', async () => {
    expect(await ids(undefined, '10')).toEqual([1]);
    expect(await ids(undefined, ['10', '30', '10'])).toEqual([1, 3]);
    expect(await ids('0', ['10', '30'])).toEqual([3]);
    for (const empty of [undefined, '', 'x', '-1']) expect(await ids(undefined, empty)).toEqual([1, 2, 3, 4]);
  });
});
