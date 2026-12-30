import { EducationLeadWorkflowService } from './education-lead-workflow.service';

describe('Education lead cycle creation', () => {
  it('muestra en el chat titular y cobertura por separado y retira la cobertura al volver', async () => {
    const service = new EducationLeadWorkflowService({
      users: { findFirst: async ({ where }: { where: { email: { equals: string } } }) => ({
        email: where.email.equals, first_name: where.email.equals === 'ana@example.test' ? 'Ana' : 'Luis', last_name: 'Paz',
      }) },
      lead_status_definitions: { findFirst: async () => ({ label: 'Contactado' }) },
    } as never);
    const active = await service.labelsForOne('ana@example.test', 'contactado', 'luis@example.test');
    expect(active.advisor_label).toBe('Ana Paz');
    expect(active.cover_label).toBe('Luis Paz');
    expect((await service.labelsForOne('ana@example.test', 'contactado')).cover_label).toBeNull();
  });

  it('rechaza imágenes de una conversación no vinculada al ciclo antes de consultar el archivo', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const service = new EducationLeadWorkflowService({
      chat_messages: { findFirst: async () => ({ conversation_id: 8 }) },
      education_lead_conversation_links: { findFirst },
    } as never);
    await expect(service.paymentProof(27, 45)).rejects.toThrow('no pertenece');
    expect(findFirst).toHaveBeenCalledWith({ where: { cycle_id: 27, conversation_id: 8, unlinked_at: null } });
  });

  it('el asesor sin permiso de leads solo trabaja el pago del ciclo que tiene asignado', async () => {
    const count = jest.fn().mockResolvedValue(0);
    const findUnique = jest.fn().mockResolvedValue({ area: 'educacion', contact_id: 3, person_id: 4, program_id: null, program: null });
    const service = new EducationLeadWorkflowService({ education_lead_cycles: { count, findUnique } } as never);
    const asesor = { id: 9, area: 'educacion', permissions: [], isMaster: false, isBootstrapAdmin: false } as never;
    await expect(service.assertCanWorkCycle(asesor, 27)).rejects.toThrow('asesor asignado');
    expect(count).toHaveBeenCalledWith({ where: { id: 27, OR: [
      { assigned_user_id: 9 },
      { closed_at: { not: null }, lead_status: { is: { slug: 'venta_exitosa' } },
        conversation_links: { some: { conversation: { assigned_user_id: 9 } } } },
    ] } });
    count.mockResolvedValue(1);
    await expect(service.assertCanWorkCycle(asesor, 27)).resolves.toBeUndefined();
  });

  it('deja que ONE valide al participante aunque el contacto no tenga DNI', async () => {
    const contact = { name: 'Ana', dni: null };
    const findUnique = jest.fn().mockResolvedValue({ contact });
    const service = new EducationLeadWorkflowService({ education_lead_cycles: { findUnique } } as never);
    await expect(service.paymentContact(27)).resolves.toEqual(contact);
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 27 } }));
  });

  it('recibe de ONE los datos del cliente: nombre confirmado, correo y DNI solo si faltan, nunca el celular', async () => {
    const update = jest.fn();
    const contact = { id: 3, area: 'educacion', name: 'Anita 🌸', last_name: '', email: 'ya@tiene.pe', dni: '11111111' };
    const findFirst = jest.fn().mockResolvedValue(null);
    const tx = {
      education_lead_cycles: { findUnique: async () => ({ area: 'educacion', contact }) },
      contacts: { findFirst, update, findUnique: async () => null },
      contact_attributes: { findFirst: async () => null, create: jest.fn(), upsert: jest.fn(), updateMany: async () => ({ count: 1 }) },
      audit_logs: { create: jest.fn() },
    };
    const service = new EducationLeadWorkflowService({ $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } as never);
    const input = { name: 'Ana', last_name: 'Paz', email: 'ANA@mail.pe', dni: '72921560' };
    await expect(service.applyContactFromOne(27, input)).resolves.toEqual({ changed: true });
    expect(update.mock.calls[0][0]).toEqual({ where: { id: 3 }, data: { name: 'Ana', last_name: 'Paz', updated_at: expect.any(Date) } });
    // Correo y DNI de otro contacto: no se copian ni fallan.
    Object.assign(contact, { name: 'Ana', last_name: 'Paz', email: null, dni: null });
    findFirst.mockResolvedValue({ id: 99 });
    await expect(service.applyContactFromOne(27, input)).resolves.toEqual({ changed: false, reason: 'sin_cambio' });
    contact.dni = '11111111';
    findFirst.mockResolvedValue(null);
    await service.applyContactFromOne(27, input);
    expect(update.mock.calls[1][0].data).toEqual({ email: 'ana@mail.pe', updated_at: expect.any(Date) });
  });

  describe('contacto editado en ONE (overwrite)', () => {
    const base = { id: 3, area: 'educacion', person_id: 5, name: 'Anita', last_name: 'Paz', email: 'a@mail.pe', dni: '11111111', phone: '51911111111', whatsapp_user_id: null as string | null };
    function setup(over: Partial<typeof base> = {}, found: { contact?: object; chat?: (where: Record<string, unknown>) => object | null } = {}) {
      const update = jest.fn();
      const log = jest.fn();
      const tx = {
        education_lead_cycles: { findUnique: async () => ({ area: 'educacion', contact: { ...base, ...over } }) },
        contacts: { findMany: async () => [{ area: 'educacion' }], findFirst: async () => found.contact ?? null, findUnique: async () => null, update },
        conversations: { findFirst: async ({ where }: { where: Record<string, unknown> }) => found.chat?.(where) ?? null },
        whatsapp_lines: { findMany: async () => [{ display_phone_number: '+51 905 000 001' }] },
        contact_attributes: { findFirst: async () => null, create: jest.fn(), upsert: jest.fn(), updateMany: async () => ({ count: 1 }) },
        audit_logs: { create: log },
      };
      const service = new EducationLeadWorkflowService({ $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } as never);
      return { update, log, send: (input: object) => service.applyContactFromOne(27, { ...input, overwrite: true }) };
    }

    it('reemplaza lo que viene, borra lo vacío y guarda lo anterior', async () => {
      const { send, update, log } = setup();
      await expect(send({ name: 'Ana', email: null, dni: '72921560', phone: '+51 922 222 222' })).resolves.toEqual({ changed: true, kept: {} });
      expect(update.mock.calls[0][0].data).toEqual({ name: 'Ana', email: null, dni: '72921560', phone: '51922222222', updated_at: expect.any(Date) });
      expect(log.mock.calls[0][0].data.meta.previous).toEqual({ name: 'Anita', email: 'a@mail.pe', dni: '11111111', phone: '51911111111' });
    });

    it('conserva el celular del que depende el chat, el de una línea y los datos de otro contacto', async () => {
      const chat = setup({}, { chat: () => ({ id: 1 }) });
      await expect(chat.send({ phone: '51922222222', name: 'Ana' })).resolves.toEqual({ changed: true, kept: { phone: 'chat' } });
      expect(chat.update.mock.calls[0][0].data).toEqual({ name: 'Ana', updated_at: expect.any(Date) });
      await expect(setup().send({ phone: '905000001' })).resolves.toEqual({ changed: false, kept: { phone: 'linea' } });
      await expect(setup({}, { contact: { id: 99 } }).send({ phone: '51922222222', email: 'x@mail.pe', dni: '22222222' }))
        .resolves.toEqual({ changed: false, kept: { phone: 'otro_contacto', email: 'otro_contacto', dni: 'otro_contacto' } });
    });

    it('con identidad de WhatsApp el celular cambia, salvo que su chat ya use un número', async () => {
      const user = { whatsapp_user_id: 'PE.1' };
      await expect(setup(user).send({ phone: '51922222222' })).resolves.toEqual({ changed: true, kept: {} });
      await expect(setup(user, { chat: (where) => ('contact_id' in where ? { id: 1 } : null) }).send({ phone: '51922222222' }))
        .resolves.toEqual({ changed: false, kept: { phone: 'chat' } });
    });
  });

  const now = new Date('2026-09-23T12:00:00Z');
  const origin = {
    id: 7, area: 'educacion_ep', contact_id: 10, channel: 'meta_lead_form',
    source_key: 'form-1', source_label: 'Formulario EP', first_seen_at: now,
  };

  function setup(previousStatus: string, previousAt: Date, previousClosedAt: Date | null = null) {
    const previous = {
      id: 1, contact_id: 10, area: 'educacion_ep', assigned_user_id: 22,
      assigned_user: { first_name: 'Ana', last_name: 'Soto', email: 'ana@example.org' },
      last_interaction_at: previousAt,
      closed_at: previousClosedAt,
      first_inbound_at: previousAt,
      lead_status: {
        slug: previousStatus,
        label: previousStatus,
        is_terminal: ['convertido', 'venta_exitosa', 'perdido', 'no_interesado'].includes(previousStatus),
      },
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
      education_lead_entries: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 8 }),
      },
      education_lead_cycles: {
        findFirst: jest.fn().mockResolvedValue(previous),
        create: jest.fn().mockResolvedValue({ id: 2 }),
        update: jest.fn(),
      },
      education_lead_alerts: { create: jest.fn().mockResolvedValue({ id: 1 }) },
      education_lead_conversation_links: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      lead_status_definitions: { findFirst: jest.fn().mockResolvedValue({ id: 99 }) },
      conversations: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      contacts: {
        findUnique: jest.fn().mockResolvedValue({
          person_id: 55, business_area_id: 3, lead_status_id: null, lead_score: null,
        }),
        update: jest.fn(),
      },
    };
    const prisma = {
      contact_origins: { findUnique: jest.fn().mockResolvedValue(origin) },
      app_settings: {
        findUnique: jest.fn().mockResolvedValue({ value: '1' }),
      },
      $transaction: (fn: (client: typeof tx) => Promise<void>) => fn(tx),
    };
    return { service: new EducationLeadWorkflowService(prisma as never), tx };
  }

  it('does not create another intake while inbound messages remain in the same session', async () => {
    const linkTx = {
      $queryRaw: jest.fn().mockResolvedValue([{ closed_at: null }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      education_lead_conversation_links: {
        findFirst: jest.fn().mockResolvedValue({ id: 1 }),
      },
    };
    const prisma = {
      contacts: { findUnique: jest.fn().mockResolvedValue({ person_id: 55 }) },
      education_lead_entries: {
        findFirst: jest.fn().mockResolvedValue({
          occurred_at: new Date(now.getTime() - 90 * 86400000), classification: 'new',
        }),
        create: jest.fn(),
      },
      education_lead_cycles: {
        findFirst: jest.fn().mockResolvedValue({
          id: 2,
          last_interaction_at: new Date(now.getTime() - 60 * 60 * 1000),
          closed_at: null,
          first_inbound_at: new Date(now.getTime() - 60 * 60 * 1000),
          lead_status: { slug: 'contactado', is_terminal: false },
        }),
        update: jest.fn(),
        create: jest.fn(),
      },
      conversations: { findUnique: jest.fn().mockResolvedValue({ whatsapp_line: null }) },
      chat_messages: { findFirst: jest.fn().mockResolvedValue({
        created_at: new Date(now.getTime() - 60 * 60 * 1000),
      }) },
      // linkConversation uses a short transaction; must not open a new cycle.
      $transaction: jest.fn(async (fn: (client: typeof linkTx) => Promise<unknown>) => fn(linkTx)),
    };
    const service = new EducationLeadWorkflowService(prisma as never);
    await service.recordInbound({ area: 'educacion_ep', contactId: 10,
      conversationId: 4, messageId: 20, occurredAt: now });
    expect(prisma.education_lead_cycles.update).toHaveBeenCalledWith({
      where: { id: 2 }, data: expect.objectContaining({ last_interaction_at: now }),
    });
    expect(prisma.education_lead_cycles.create).not.toHaveBeenCalled();
    expect(prisma.education_lead_entries.create).not.toHaveBeenCalled();
  });

  it('does not reopen after a closed cycle on organic inbound', async () => {
    const closedAt = new Date(now.getTime() - 10 * 86400000);
    const prisma = {
      contacts: { findUnique: jest.fn().mockResolvedValue({ person_id: 55 }) },
      education_lead_entries: { findFirst: jest.fn().mockResolvedValue(null) },
      education_lead_cycles: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null) // no open cycle
          .mockResolvedValueOnce({
            id: 1,
            closed_at: closedAt,
            close_reason: 'sold',
            last_interaction_at: closedAt,
            lead_status: { slug: 'convertido', is_terminal: true },
          }),
        update: jest.fn(),
      },
      conversations: { findUnique: jest.fn().mockResolvedValue({ whatsapp_line: { program_id: 9 } }) },
      chat_messages: { findFirst: jest.fn() },
      $transaction: jest.fn(),
    };
    const service = new EducationLeadWorkflowService(prisma as never);
    await service.recordInbound({
      area: 'educacion_ep',
      contactId: 10,
      conversationId: 4,
      messageId: 21,
      occurredAt: now,
      channel: 'organic_wa',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.education_lead_cycles.findFirst).toHaveBeenCalledTimes(2);
  });

  it('rejects clearing an advisor instead of reassigning directly', async () => {
    const prisma = { contacts: { findFirst: jest.fn().mockResolvedValue({ id: 10 }) } };
    const service = new EducationLeadWorkflowService(prisma as never);
    await expect(service.updateManagement(10, 'educacion_ep', {
      assigned_user_id: null,
    })).rejects.toThrow('desde la cola de MALI ONE');
  });

  it('does not create a cycle when an explicit opportunity does not belong to the contact', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      education_lead_cycles: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };
    const prisma = {
      contacts: { findFirst: jest.fn().mockResolvedValue({ id: 10, person_id: 55 }) },
      education_lead_cycles: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    };
    await expect(new EducationLeadWorkflowService(prisma as never).updateManagement(
      10, 'educacion_ep', { lead_id: 999 },
    )).rejects.toThrow('Oportunidad no encontrada');
    expect(tx.education_lead_cycles.create).not.toHaveBeenCalled();
  });

  it('opens the reviewed conflict as a new cycle without advisor (MALI ONE assigns it)', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      education_lead_entries: {
        findFirst: jest.fn().mockResolvedValue({ id: 8, area: 'educacion_ep',
          contact_id: 10, classification: 'conflict', reviewed_at: null,
          cycle_id: 1, occurred_at: now }),
        update: jest.fn().mockResolvedValue({ id: 8 }),
      },
      education_lead_cycles: {
        findFirst: jest.fn().mockResolvedValue({ id: 1, assigned_user_id: 22,
          started_at: new Date(now.getTime() - 70 * 86400000), closed_at: null }),
        create: jest.fn().mockResolvedValue({ id: 2 }),
        update: jest.fn(),
      },
      education_lead_alerts: { create: jest.fn().mockResolvedValue({ id: 1 }) },
      lead_status_definitions: { findFirst: jest.fn().mockResolvedValue({ id: 99 }) },
      contacts: {
        findUnique: jest.fn().mockResolvedValue({ person_id: 55, business_area_id: 3 }),
        update: jest.fn(),
      },
      conversations: { updateMany: jest.fn() },
      audit_logs: { create: jest.fn() },
    };
    const prisma = { $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) };
    await new EducationLeadWorkflowService(prisma as never)
      .reviewEntry(8, 'educacion_ep', 'open_new');
    expect(tx.education_lead_cycles.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      person_id: 55, assigned_user_id: null, requires_review: true,
    }) });
    expect(tx.conversations.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the last non-empty course when a later organic entry has no payload', async () => {
    const count = jest.fn().mockResolvedValue(0);
    const item = {
      id: 40, area: 'educacion', contact_id: 10, person_id: 55,
      started_at: now, last_interaction_at: now, closed_at: null,
      assigned_user_id: 22, assigned_user: null, lead_status_id: null, lead_status: null,
      lead_score: null, requires_review: false,
      program: { slug: 'ep', label: 'Extensión profesional' },
      contact: { id: 10, person_id: 55, name: 'Luz', last_name: 'Ramos',
        phone: '999111222', email: null, whatsapp_user_id: null, conversations: [] },
      conversation_links: [],
      entries: [
        { channel: 'organic_wa', source_label: 'WhatsApp', assignment_rule: 'same_advisor',
          classification: 'duplicate', occurred_at: now, origin: { payload: {} } },
        { channel: 'meta_lead_form', source_label: 'Formulario EP', assignment_rule: 'new_number',
          classification: 'new', occurred_at: new Date(now.getTime() - 86400000),
          origin: { payload: { curso: 'Cerámica' } } },
      ],
    };
    const prisma = {
      education_lead_cycles: { count, findMany: jest.fn().mockResolvedValue([item]) },
      $transaction: (queries: Array<Promise<unknown>>) => Promise.all(queries),
    };
    const result = await new EducationLeadWorkflowService(prisma as never).listCycles({
      area: 'educacion_ep', view: 'open',
    });
    expect(result.items[0]).toEqual(expect.objectContaining({
      curso_interes: 'Cerámica',
      source_label: 'WhatsApp',
      channel: 'organic_wa',
    }));
  });

});
