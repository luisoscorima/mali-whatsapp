import { ContactsService } from './contacts.service';
import { businessAccessContext } from '../business-model/business-access.context';

describe('Contact phone identity', () => {
  it('rejects replacing an existing phone before mutating contact or conversations', async () => {
    const prisma = {
      contacts: {
        findFirst: jest.fn().mockResolvedValue({
          id: 7, area: 'ti', name: 'Ana', last_name: '',
          phone: '51911111111', whatsapp_user_id: null,
        }),
        update: jest.fn(),
      },
      segment_definitions: { findMany: jest.fn().mockResolvedValue([{ slug: 'clientes' }]) },
      conversations: { updateMany: jest.fn() },
    };
    const service = new ContactsService(prisma as never, {} as never);
    await expect(service.update(
      { area: 'ti' } as never,
      7,
      { name: 'Ana', phone: '51922222222', segments: ['clientes'] },
    )).rejects.toThrow('El teléfono no se puede cambiar');
    expect(prisma.contacts.update).not.toHaveBeenCalled();
    expect(prisma.conversations.updateMany).not.toHaveBeenCalled();
  });
});

it('skips a contact outside segment access when assigning attributes in bulk', async () => {
  const tx = {
    contacts: { findFirst: jest.fn().mockResolvedValue(null) },
    contact_segments: { findMany: jest.fn() },
  };
  const prisma = {
    contact_attribute_definitions: {
      findMany: jest.fn().mockResolvedValue([{ slug: 'curso' }]),
    },
    $transaction: async (fn: (client: typeof tx) => Promise<void>) => fn(tx),
  };
  const service = new ContactsService(
    prisma as never,
    { write: jest.fn() } as never,
  );
  const result = await businessAccessContext.run({
    businessAreaId: 4,
    canonicalArea: 'educacion',
    mode: 'all',
    lineMode: 'all',
    programIds: [],
    lineIds: [],
    categorySlugs: null,
    segmentInclude: [{ id: 7, slug: 'clientes', programId: 2 }],
    segmentExclude: [],
  }, () => service.bulkSetAttribute({ area: 'educacion' } as never, 'curso', 'A', [9]));

  expect(result).toEqual({ updated: 0 });
  expect(tx.contacts.findFirst).toHaveBeenCalledWith({
    where: {
      id: 9,
      area: 'educacion',
      contact_segments: {
        some: { OR: [{ business_area_id: 4, segment_slug: 'clientes', program_id: 2 }] },
      },
    },
    select: { id: true },
  });
  expect(tx.contact_segments.findMany).not.toHaveBeenCalled();
});
