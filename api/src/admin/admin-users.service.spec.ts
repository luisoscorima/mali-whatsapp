import { AdminUsersService } from './admin-users.service';

describe('AdminUsersService directory filters', () => {
  it('returns assigned areas and Education categories with one batched user lookup', async () => {
    const education = {
      business_area_id: 2,
      business_area: { slug: 'educacion' },
      access_mode: 'restricted',
      include_general: false,
      programs: [{ program: { slug: 'ca', active: true } }],
      lines: [
        { line_id: 1, line: { business_area_id: 2, program: { slug: 'ep' } } },
        { line_id: 2, line: { business_area_id: 2, program: null } },
      ],
      line_exclusions: [{ line_id: 2 }],
    };
    const common = {
      area: 'pam',
      business_area: { slug: 'pam' },
      created_at: new Date('2026-01-01T00:00:00Z'),
      user_areas: [],
    };
    const findMany = jest.fn().mockResolvedValue([
      {
        ...common,
        id: 1,
        memberships: [education],
        user_areas: [{ area: 'patronato' }],
      },
      {
        ...common,
        id: 2,
        is_master: true,
        memberships: [education],
      },
      {
        ...common,
        id: 3,
        area: 'educacion_ep',
        business_area: { slug: 'educacion' },
        memberships: [],
      },
    ]);
    const service = new AdminUsersService(
      { users: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.list()).resolves.toEqual([
      expect.objectContaining({
        id: 1,
        extra_areas: ['patronato', 'educacion'],
        categories: ['ca', 'ep'],
      }),
      expect.objectContaining({ id: 2, extra_areas: [], categories: [] }),
      expect.objectContaining({ id: 3, extra_areas: [], categories: ['ep'] }),
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});

describe('AdminUsersService cambios desde MALI ONE', () => {
  const person = (id: number, role: string | null, more: object = {}) => ({
    id, email: `u${id}@mali.pe`, name: `u${id}`, role, area: 'educacion', extra_areas: [],
    categories: ['general', 'ca', 'sur'], include_lines: [], exclude_lines: [], editable: true, ...more,
  });
  function build() {
    const service = new AdminUsersService({} as never, {} as never, {} as never, {} as never);
    jest.spyOn(service, 'educationDirectory').mockResolvedValue([
      person(1, 'coordinador'), person(2, 'asesor_comercial'), person(3, 'master', { editable: false }),
    ] as never);
    jest.spyOn(service, 'getById').mockResolvedValue({
      area: 'educacion', extra_areas: ['pam'], categories: ['general', 'ca', 'sur'],
    } as never);
    const update = jest.spyOn(service, 'update').mockResolvedValue({} as never);
    return { service, update };
  }

  it('mover de equipo cambia CA por EP y conserva general, zonas, rol y áreas', async () => {
    const { service, update } = build();
    await service.updateFromOne(2, { team: 'ep', actor_email: 'U1@mali.pe' });
    expect(update.mock.calls[0][2]).toEqual({
      area: 'educacion', extra_areas: ['pam'], role_slug: 'asesor_comercial', categories: ['general', 'sur', 'ep'],
    });
  });

  it('cambiar el rol no toca las categorías', async () => {
    const { service, update } = build();
    await service.updateFromOne(2, { role_slug: 'cajero', actor_email: 'u1@mali.pe' });
    expect(update.mock.calls[0][2]).toMatchObject({ role_slug: 'cajero', categories: undefined });
  });

  it.each([
    ['un asesor no cambia a nadie', 1, { role_slug: 'cajero', actor_email: 'u2@mali.pe' }],
    ['nadie cambia su propio rol', 1, { role_slug: 'cajero', actor_email: 'u1@mali.pe' }],
    ['un master no se toca', 3, { role_slug: 'cajero', actor_email: 'u1@mali.pe' }],
    ['no se da el rol Master', 2, { role_slug: 'master', actor_email: 'u1@mali.pe' }],
    ['correo desconocido', 2, { role_slug: 'cajero', actor_email: 'x@mali.pe' }],
  ])('%s', async (_name, id, input) => {
    const { service, update } = build();
    await expect(service.updateFromOne(id, input)).rejects.toThrow();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('AdminUsersService.educationDirectory', () => {
  it('solo manda a ONE a quien tiene Educación, más los master', async () => {
    const membership = { role_slug: 'asesor_comercial', lines: [], line_exclusions: [], category_exits: [] };
    const users = [
      { id: 1, email: 'Edu@mali.pe', area: 'educacion', extra_areas: [], categories: ['ca'], role_slug: 'asesor_comercial', is_master: false },
      { id: 2, email: 'pam@mali.pe', area: 'pam', extra_areas: [], categories: [], role_slug: 'coordinador', is_master: false },
      { id: 3, email: 'ti@mali.pe', area: 'ti', extra_areas: [], categories: [], role_slug: 'master', is_master: true },
    ];
    const prisma = { users: { findMany: jest.fn().mockResolvedValue([
      { id: 1, first_name: 'Edu', last_name: null, is_provisioned: true, memberships: [membership] },
      { id: 2, first_name: 'Pam', last_name: null, is_provisioned: true, memberships: [] },
      { id: 3, first_name: 'Ti', last_name: null, is_provisioned: true, memberships: [] },
    ]) } };
    const service = new AdminUsersService(prisma as never, {} as never, {} as never, {} as never);
    jest.spyOn(service, 'list').mockResolvedValue(users as never);
    const rows = await service.educationDirectory();
    expect(rows.map((row) => [row.email, row.role, row.editable])).toEqual([
      ['edu@mali.pe', 'asesor_comercial', true],
      ['ti@mali.pe', 'master', false],
    ]);
  });
});
