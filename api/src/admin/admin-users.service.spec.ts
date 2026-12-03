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
