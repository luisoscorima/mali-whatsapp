import { CrmService } from './crm.service';
import { LeadsService } from '../leads/leads.service';

describe('CRM Educación', () => {
  it('expone BSUID y username de un contacto PAM sin teléfono y permite buscarlos', async () => {
    const row = { id: 12, area: 'pam', name: 'Ana', last_name: '', phone: null,
      whatsapp_user_id: 'PE.987', conversations: [{ wa_username: 'ana_mali' }],
      email: null, dni: null, opt_in: true, opt_in_email: false, active: true,
      contact_attributes: [], contact_segments: [], education_lead_cycles: [],
      lead_status_id: null, lead_status: null,
      created_at: new Date('2026-01-01'), updated_at: new Date('2026-01-01') };
    const prisma = {
      contacts: { count: jest.fn().mockResolvedValue(1), findMany: jest.fn().mockResolvedValue([row]) },
      $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    };
    const result = await new CrmService(prisma as never, {} as never)
      .listContacts({ area: 'pam', q: '@ana_mali' });
    expect(result.items[0]).toMatchObject({ phone: null,
      whatsapp_user_id: 'PE.987', wa_username: 'ana_mali' });
    expect(prisma.contacts.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ area: { in: ['pam'] }, AND: expect.arrayContaining([
        expect.objectContaining({ OR: expect.arrayContaining([
          expect.objectContaining({ conversations: { some: {
            wa_username: { contains: 'ana_mali', mode: 'insensitive' },
          } } }),
        ]) }),
      ]) }),
    }));
  });

  it('solo registra un chat orgánico si no hay otro origen atribuible', async () => {
    const firstSeen = new Date('2026-01-03T10:00:00Z');
    const seenAt = new Date('2026-01-05T10:00:00Z');
    const findFirst = jest.fn().mockResolvedValueOnce({ id: 1, contact_id: 10,
      channel: 'meta_lead_form', source_key: null, source_label: 'Formulario',
      last_seen_at: seenAt }).mockResolvedValueOnce(null);
    const firstInbound = jest.fn().mockImplementation(({ orderBy }) =>
      Promise.resolve(orderBy?.id ? { id: 3 } : { created_at: firstSeen }));
    const recordInbound = jest.fn();
    const service = new LeadsService({
      conversations: { findFirst: jest.fn().mockResolvedValue(null) },
      contacts: { findFirst: jest.fn() },
      contact_origins: { findFirst },
      chat_messages: { findFirst: firstInbound },
    } as never, { recordInbound } as never, {} as never);
    const upsert = jest.spyOn(service, 'upsertOrigin').mockResolvedValue({
      origin_id: 5, contact_id: 10, created: true,
    });
    const input = { area: 'educacion_ep', conversationId: 20, contactId: 10,
      phone: '51999999999', whatsappUserId: null, seenAt };

    await service.recordEducationOrganicOrigin(input);
    expect(upsert).not.toHaveBeenCalled();
    await service.recordEducationOrganicOrigin(input);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      area: 'educacion',
      program_slug: 'ep',
      channel: 'organic_wa',
      external_id: 'conversation:20',
      first_seen_at: firstSeen,
      last_seen_at: seenAt,
    }));
    await service.recordEducationOrganicOrigin({ ...input, area: 'pam' });
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(recordInbound).toHaveBeenCalledTimes(2);
  });

  it('no crea orgánico si hay TikTok en educacion aunque contactId llegue vacío', async () => {
    const seenAt = new Date('2026-10-30T08:50:36Z');
    const originsFindFirst = jest.fn().mockResolvedValue({
      id: 20819, contact_id: 37918, channel: 'tiktok',
      source_key: 'form', source_label: 'Form TikTok', last_seen_at: seenAt,
    });
    const recordInbound = jest.fn();
    const service = new LeadsService({
      conversations: { findFirst: jest.fn().mockResolvedValue(null) },
      contacts: { findFirst: jest.fn().mockResolvedValue({ id: 37918 }) },
      contact_origins: { findFirst: originsFindFirst },
      chat_messages: {
        findFirst: jest.fn().mockResolvedValue({ created_at: seenAt, id: 1 }),
      },
    } as never, { recordInbound } as never, {} as never);
    const upsert = jest.spyOn(service, 'upsertOrigin').mockResolvedValue({
      origin_id: 99, contact_id: 37918, created: true,
    });

    await service.recordEducationOrganicOrigin({
      area: 'educacion_ca', conversationId: 81509, contactId: null,
      phone: '51984344366', whatsappUserId: null, seenAt, messageId: 1,
    });

    expect(upsert).not.toHaveBeenCalled();
    expect(originsFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        area: 'educacion',
        channel: { not: 'organic_wa' },
      }),
    }));
    expect(recordInbound).toHaveBeenCalledWith(expect.objectContaining({
      channel: 'tiktok',
      contactId: 37918,
      originId: 20819,
    }));
  });

  it('registra como lead orgánico una identidad BSUID sin teléfono', async () => {
    const seenAt = new Date('2026-09-24T10:00:00Z');
    const service = new LeadsService({
      conversations: {
        findFirst: jest.fn().mockResolvedValue({
          whatsapp_line: { program: { slug: 'ca' } },
        }),
      },
      contacts: { findFirst: jest.fn().mockResolvedValue(null) },
      contact_origins: { findFirst: jest.fn().mockResolvedValue(null) },
      chat_messages: { findFirst: jest.fn().mockResolvedValue({ created_at: seenAt }) },
    } as never, { recordInbound: jest.fn() } as never, {} as never);
    const upsert = jest.spyOn(service, 'upsertOrigin').mockResolvedValue({
      origin_id: 9, contact_id: 11, created: true,
    });

    await service.recordEducationOrganicOrigin({
      area: 'educacion_ca', conversationId: 42, contactId: null,
      phone: null, whatsappUserId: 'PE.13491208655302741918',
      name: 'ponce.de.leon08', seenAt, messageId: 123,
    });

    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      channel: 'organic_wa', phone: null,
      whatsapp_user_id: 'PE.13491208655302741918',
      contact: expect.objectContaining({
        whatsapp_user_id: 'PE.13491208655302741918',
      }),
    }));
  });
});
