import { Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/auth.types';
import {
  businessAccessContext,
  type BusinessAccessScope,
} from '../business-model/business-access.context';
import { SegmentsService } from './segments.service';

describe('segment access by ID', () => {
  const access: BusinessAccessScope = {
    businessAreaId: 3,
    canonicalArea: 'educacion',
    mode: 'all',
    lineMode: 'all',
    programIds: [],
    lineIds: [],
    categorySlugs: null,
    segmentInclude: [{ id: 10, slug: 'prueba', programId: 1 }],
    segmentExclude: [{ id: 11, slug: 'prueba', programId: 2 }],
  };

  it('hides excluded definitions from detail and export even if a granted slug matches', async () => {
    const prisma = {
      segment_definitions: { findFirst: jest.fn().mockResolvedValue({ id: 11 }) },
      $queryRaw: jest.fn(),
    };
    const service = new SegmentsService(prisma as never, {} as never);
    await businessAccessContext.run(access, async () => {
      await expect(service.getDetail('educacion', 11)).rejects.toThrow('Segmento no encontrado');
      await expect(service.exportMembers('educacion', 11)).rejects.toThrow('Segmento no encontrado');
    });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('scopes members of visible definitions in detail and export', async () => {
    const prisma = {
      segment_definitions: {
        findFirst: jest.fn().mockResolvedValue({
          id: 10,
          program_id: 1,
          slug: 'prueba',
          created_at: new Date(),
          updated_at: new Date(),
        }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const service = new SegmentsService(prisma as never, {} as never);
    await businessAccessContext.run(access, async () => {
      await service.getDetail('educacion', 10);
      await service.exportMembers('educacion', 10);
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    for (const [query] of prisma.$queryRaw.mock.calls) {
      expect(query.text).toMatch(/WHERE access_cs.contact_id = c.id/);
      expect(query.text).toMatch(/WHERE access_csx.contact_id = c.id/);
      expect(query.values).toEqual(expect.arrayContaining([10, 11]));
    }
  });

  it('scopes deletion to the exact program and explains a permissions reference', async () => {
    const dependencyError = new Prisma.PrismaClientKnownRequestError(
      'segment has permissions',
      { code: 'P2003', clientVersion: 'test' },
    );
    const prisma = {
      segment_definitions: {
        findFirst: jest.fn().mockResolvedValue({ id: 10, slug: 'prueba', program_id: 1 }),
        delete: jest.fn(),
      },
      contact_segments: { deleteMany: jest.fn() },
      $transaction: jest.fn().mockRejectedValue(dependencyError),
    };
    const service = new SegmentsService(prisma as never, {} as never);
    const actor = { area: 'educacion' } as AuthUser;
    await businessAccessContext.run(access, async () => {
      await expect(service.remove(actor, 10)).rejects.toThrow(
        'Retira el segmento de los permisos de usuario antes de eliminarlo',
      );
    });
    expect(prisma.contact_segments.deleteMany).toHaveBeenCalledWith({
      where: { area: 'educacion', segment_slug: 'prueba', program_id: 1 },
    });
  });
});
