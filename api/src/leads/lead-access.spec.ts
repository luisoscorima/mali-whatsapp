import type { AuthUser } from '../auth/auth.types';
import { runWithBusinessAccess } from '../business-model/business-access.context';
import { EducationLeadWorkflowService } from './education-lead-workflow.service';
import { LeadsService } from './leads.service';

describe('lead access by ID', () => {
  const user = {
    id: 1,
    area: 'educacion',
    isMaster: false,
    businessAccess: {
      businessAreaId: 3,
      canonicalArea: 'educacion',
      mode: 'all',
      lineMode: 'restricted',
      programIds: [],
      lineIds: [],
      categorySlugs: null,
      segmentInclude: null,
      segmentExclude: [{ id: 8, slug: 'oculto', programId: 4 }],
    },
  } satisfies Partial<AuthUser>;
  const actor = user as unknown as AuthUser;
  const contactScope = {
    NOT: {
      contact_segments: {
        some: { OR: [{ business_area_id: 3, segment_slug: 'oculto', program_id: 4 }] },
      },
    },
  };

  it('scopes attribute changes to the contact of the requested cycle', async () => {
    const prisma = {
      app_settings: { findUnique: jest.fn().mockResolvedValue({ value: '1' }) },
      education_lead_cycles: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(),
    };
    const service = new EducationLeadWorkflowService(prisma as never);

    await expect(runWithBusinessAccess(actor, () =>
      service.setLeadAttributes(10, { curso: 'Prueba' }, undefined, actor),
    )).rejects.toThrow('Lead no encontrado');
    expect(prisma.education_lead_cycles.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 10, contact: { is: contactScope } } }),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('scopes status changes to a visible contact before resolving the status or cycle', async () => {
    const prisma = {
      contacts: { findFirst: jest.fn().mockResolvedValue(null) },
      lead_status_definitions: { findFirst: jest.fn() },
    };
    const service = new LeadsService(prisma as never, {} as never, {} as never);

    await expect(runWithBusinessAccess(actor, () =>
      service.setContactStatus('educacion', 11, 20, { user: actor }),
    )).rejects.toThrow('Contacto no encontrado');
    expect(prisma.contacts.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 11, area: 'educacion', ...contactScope } }),
    );
    expect(prisma.lead_status_definitions.findFirst).not.toHaveBeenCalled();
  });

  it('rejects a conversation when no lines are allowed', () => {
    const service = new EducationLeadWorkflowService({} as never);
    expect(() => service.assertCanAccessLeadContext(actor, { area: 'educacion' }, 7))
      .toThrow('No autorizado para esta línea');
    expect(() => service.assertCanAccessLeadContext(actor, { area: 'educacion' }, null))
      .toThrow('No autorizado para esta línea');
    expect(() => service.assertCanAccessLeadContext(actor, { area: 'educacion' }))
      .not.toThrow();
  });

  it('requires the active area so a second membership cannot bypass its own scope', () => {
    const service = new EducationLeadWorkflowService({} as never);
    const activeInPam: AuthUser = {
      ...actor,
      area: 'pam',
      allowedAreas: ['pam', 'educacion'],
      businessAccess: { ...user.businessAccess, canonicalArea: 'pam' },
    };
    expect(() => service.assertCanAccessLeadContext(activeInPam, { area: 'educacion' }))
      .toThrow('No autorizado para el área de este lead');
  });

  it('omits inaccessible source conversations from lead chat links', async () => {
    const prisma = { conversations: { findMany: jest.fn().mockResolvedValue([]) } };
    const service = new LeadsService(prisma as never, {} as never, {} as never);
    const items = await runWithBusinessAccess(actor, () =>
      service.enrichLeadRowsWithChat('educacion', [
        { channel: 'organic_wa', contact_id: 3, conversation_id: 7 },
      ]),
    );
    expect(prisma.conversations.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ whatsapp_line_id: { in: [] } }),
      }),
    );
    expect(items[0]).toMatchObject({
      conversation_id: null,
      chat_conversation_id: null,
      came_with_inbound: false,
    });
  });
});
