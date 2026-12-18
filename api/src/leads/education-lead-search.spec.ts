import { readFileSync } from 'fs';
import { join } from 'path';
import { PGlite } from '@electric-sql/pglite';
import { contactSearchWhere, searchIds } from './education-lead-workflow.service';

const words = (q: string) =>
  (contactSearchWhere(q).AND as Array<{ OR: [{ search_text: { contains: string } }] }>).map((item) => item.OR[0].search_text.contains);

describe('buscador de captaciones', () => {
  it('separa palabras, quita tildes y une un número escrito con espacios', () => {
    expect(words(' María  GARCÍA ')).toEqual(['maria', 'garcia']);
    expect(words('+51 987 654-321')).toEqual(['987654321']);
    expect(words('45678912')).toEqual(['45678912']);
  });

  it('pasa a filtrar por texto cuando hay demasiadas coincidencias', async () => {
    const find = (total: number) => (take: number) =>
      Promise.resolve(Array.from({ length: Math.min(total, take) }, (_, id) => ({ id })));
    expect(await searchIds(find(2))).toEqual([0, 1]);
    expect(await searchIds(find(5000))).toHaveLength(5000);
    expect(await searchIds(find(9000))).toBeNull();
  });

  it('Postgres guarda el mismo texto al crear y al cambiar el contacto', async () => {
    const db = new PGlite();
    await db.exec(`CREATE TABLE contacts(id int, name text, last_name text, dni text, email text, whatsapp_user_id text, phone text);
      CREATE TABLE contact_attributes(contact_id int, attr_key text, attr_value text);
      INSERT INTO contacts VALUES(1, 'María', 'Ñáñez', NULL, 'Maria@Mail.pe', NULL, '+51 987 654 321');
      INSERT INTO contact_attributes VALUES(1, 'curso', 'Impostación vocal'), (1, 'monto', '100');`);
    await db.exec(readFileSync(join(__dirname, '../../prisma/migrations/20261218200000_contact_search_text/migration.sql'), 'utf8'));
    const text = async () => (await db.query<{ search_text: string }>('SELECT search_text FROM contacts')).rows[0].search_text;
    for (const word of [...words('maria nanez'), ...words('987 654 321'), 'maria@mail.pe']) expect(await text()).toContain(word);
    await db.exec(`UPDATE contacts SET dni = '45678912'`);
    expect(await text()).toContain('45678912');
    expect((await db.query<{ search_text: string | null }>('SELECT search_text FROM contact_attributes ORDER BY attr_key')).rows
      .map((row) => row.search_text)).toEqual(['impostacion vocal', null]);
    await db.close();
  }, 30000);
});
