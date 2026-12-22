import { mergeComplementaryContacts } from './merge-complementary-contacts.util';

type Row = {
  id: number;
  area: string;
  person_id: number;
  phone: string | null;
  whatsapp_user_id: string | null;
  dni: string | null;
  email: string | null;
  last_name: string;
  active?: boolean;
};

const row = (id: number, data: Partial<Row>): Row => ({
  id,
  area: 'educacion',
  person_id: id,
  phone: null,
  whatsapp_user_id: null,
  dni: null,
  email: null,
  last_name: '',
  ...data,
});

/** tx en memoria con los índices únicos (area, phone|dni|email) y SAVEPOINT. */
function fakeTx(rows: Row[]) {
  let saved: Row[] = [];
  const byId = (id: number) => rows.find((r) => r.id === id)!;
  const contacts = {
    update: async ({
      where,
      data,
    }: {
      where: { id: number };
      data: Partial<Row>;
    }) => {
      const me = byId(where.id);
      for (const key of ['phone', 'dni', 'email'] as const) {
        const value = data[key];
        if (
          value &&
          rows.some((r) => r !== me && r.area === me.area && r[key] === value)
        ) {
          throw Object.assign(new Error(`unique (area, ${key})`), {
            code: 'P2002',
          });
        }
      }
      Object.assign(me, data);
    },
    findUniqueOrThrow: async ({ where }: { where: { id: number } }) => {
      const { person_id, phone, whatsapp_user_id, dni, email, last_name } =
        byId(where.id);
      return { person_id, phone, whatsapp_user_id, dni, email, last_name };
    },
    count: async ({
      where,
    }: {
      where: { person_id: number; id: { not: number } };
    }) =>
      rows.filter(
        (r) => r.person_id === where.person_id && r.id !== where.id.not,
      ).length,
  };
  const empty = {
    findMany: async () => [],
    findFirst: async () => null,
    updateMany: async () => ({ count: 0 }),
    deleteMany: async () => ({ count: 0 }),
  };
  return new Proxy(
    {
      contacts,
      people: { create: async () => ({ id: 1000 }) },
      $executeRaw: async (sql: TemplateStringsArray) => {
        if (sql[0].startsWith('SAVEPOINT')) saved = rows.map((r) => ({ ...r }));
        else saved.forEach((copy) => Object.assign(byId(copy.id), copy));
        return 0;
      },
    } as Record<string, unknown>,
    { get: (target, key: string) => target[key] ?? empty },
  ) as never;
}

describe('mergeComplementaryContacts: datos con índice único', () => {
  const bsuid = () => row(1, { whatsapp_user_id: 'PE.1' });

  it('pasa teléfono, DNI y correo del descartado sin chocar consigo mismo', async () => {
    const keep = bsuid();
    const drop = row(2, {
      phone: '51900000001',
      dni: '99000001',
      email: 'a@b.pe',
    });

    await mergeComplementaryContacts(
      fakeTx([keep, drop]),
      'educacion',
      { ...keep },
      { ...drop },
    );

    expect(keep).toMatchObject({
      phone: '51900000001',
      dni: '99000001',
      email: 'a@b.pe',
    });
    expect(drop).toMatchObject({
      phone: null,
      dni: null,
      email: null,
      active: false,
    });
  });

  it('si otro contacto ya tiene el DNI, lo deja en el descartado y completa la fusión', async () => {
    const keep = bsuid();
    const drop = row(2, { phone: '51900000001', dni: '99000001' });
    // En la base real el choque llega por el trigger de `people`, desde una ficha de otra área.
    const other = row(3, { dni: '99000001' });

    await mergeComplementaryContacts(
      fakeTx([keep, drop, other]),
      'educacion',
      { ...keep },
      { ...drop },
    );

    expect(keep).toMatchObject({ phone: '51900000001', dni: null });
    expect(drop).toMatchObject({ dni: '99000001', active: false });
    expect(other.dni).toBe('99000001');
  });

  it('separa al descartado si su persona tiene fichas en otra área', async () => {
    const keep = bsuid();
    const drop = row(2, { phone: '51900000001' });
    const sibling = row(3, {
      area: 'patronato',
      person_id: 2,
      phone: '51900000001',
    });

    await mergeComplementaryContacts(
      fakeTx([keep, drop, sibling]),
      'educacion',
      { ...keep },
      { ...drop },
    );

    expect(drop.person_id).toBe(1000);
    expect(sibling.person_id).toBe(2);
  });
});
