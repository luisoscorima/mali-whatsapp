import { autoAssignConversationIfUnassigned } from '../conversations/conversation-assignment.util';
import { EducationLeadWorkflowService } from './education-lead-workflow.service';

describe('Asesor decidido en MALI ONE', () => {
  type Scope = { lineMode: 'all' | 'restricted'; lineIds?: number[]; exitLineIds?: number[]; categorySlugs: string[] | null };
  function setup(
    cycle: { assigned_user_id: number | null; closed_at: Date | null },
    advisor: { id: number; role_slug?: string; is_master?: boolean } | null,
    opts: { program?: string; lineId?: number; included?: number[]; scope?: Scope } = {},
  ) {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      education_lead_cycles: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 5, area: 'educacion', contact_id: 10, first_assigned_at: null, ...cycle,
        }),
        update: jest.fn(),
      },
      audit_logs: { create: jest.fn() },
    };
    const prisma = {
      education_lead_cycles: { findUnique: jest.fn().mockResolvedValue({
        contact_id: 10, area: 'educacion', program_id: opts.program ? 2 : null,
        program: opts.program ? { slug: opts.program } : null,
      }) },
      users: { findFirst: jest.fn().mockResolvedValue(advisor && { role_slug: 'asesor_comercial', is_master: false, ...advisor }) },
      $queryRaw: jest.fn().mockResolvedValue(opts.lineId ? [{ line_id: opts.lineId }] : []),
      $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    };
    const userAreas = {
      loadAccessBundle: jest.fn().mockResolvedValue({ areaSlugs: [], memberships: [{
        business_area: { slug: 'educacion' }, lines: (opts.included ?? []).map((line_id) => ({ line_id })),
      }] }),
      businessAccessFromBundle: jest.fn().mockResolvedValue({
        scope: { lineIds: [], ...(opts.scope ?? { lineMode: 'all', categorySlugs: null }) },
      }),
    };
    return { service: new EducationLeadWorkflowService(prisma as never, undefined, undefined, userAreas as never), tx };
  }

  it('asigna el ciclo y sus chats, y lo registra como cambio de MALI ONE', async () => {
    const { service, tx } = setup({ assigned_user_id: 3, closed_at: null }, { id: 9 });
    await expect(service.applyAssigneeFromOne({ cycleId: 5, advisorEmail: 'B@mali.pe' })).resolves.toEqual({ changed: true });
    expect(tx.education_lead_cycles.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 5 }, data: expect.objectContaining({ assigned_user_id: 9, requires_review: false }),
    }));
    // Lock del contacto + proyección del asesor a los chats del ciclo.
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    expect(tx.audit_logs.create.mock.calls[0][0].data.meta).toMatchObject({
      from_assigned_user_id: 3, to_assigned_user_id: 9, source: 'mali_one',
    });
  });

  it('consultar un chat sin titular en Educación nunca busca al primer remitente', async () => {
    for (const area of ['educacion', 'educacion_ca', 'educacion_ep']) {
      const db = { conversations: { findFirst: async () => ({ assigned_user_id: null }) } };
      expect(await autoAssignConversationIfUnassigned(db as never, {} as never, area, 1, 'auto_first_sender')).toBe(false);
    }
  });

  it('repara chats desfasados incluso si el ciclo ya tiene el titular correcto', async () => {
    const { service, tx } = setup({ assigned_user_id: 9, closed_at: null }, { id: 9 });
    await service.applyAssigneeFromOne({ cycleId: 5, advisorEmail: 'a@mali.pe' });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    expect(tx.education_lead_cycles.update).not.toHaveBeenCalled();
  });

  it('acepta una desasignación explícita de ONE', async () => {
    const { service, tx } = setup({ assigned_user_id: 9, closed_at: null }, null);
    await service.applyAssigneeFromOne({ cycleId: 5, advisorEmail: null });
    expect(tx.education_lead_cycles.update.mock.calls[0][0].data.assigned_user_id).toBeNull();
  });

  it('no cambia el ciclo con el mismo asesor, si está cerrado o el asesor no es válido', async () => {
    const ca: Scope = { lineMode: 'restricted', lineIds: [1], categorySlugs: ['ca'] };
    const cases: Array<[ReturnType<typeof setup>, string]> = [
      [setup({ assigned_user_id: 9, closed_at: null }, { id: 9 }), 'sin_cambio'],
      // Mismo asesor sin el programa: «sin cambio» antes de revisar permisos.
      [setup({ assigned_user_id: 9, closed_at: null }, { id: 9, role_slug: 'cajero' }, { program: 'ep', scope: ca }), 'sin_cambio'],
      [setup({ assigned_user_id: 3, closed_at: new Date() }, { id: 9 }), 'ciclo_cerrado'],
      [setup({ assigned_user_id: 3, closed_at: null }, null), 'asesor_no_existe_en_wa'],
      [setup({ assigned_user_id: 3, closed_at: null }, { id: 9, role_slug: 'cajero' }), 'asesor_no_existe_en_wa'],
      [setup({ assigned_user_id: null, closed_at: null }, { id: 9 }, { program: 'ep', scope: ca }), 'asesor_sin_acceso_al_programa'],
      [setup({ assigned_user_id: null, closed_at: null }, { id: 9 }, { program: 'ca', lineId: 52, scope: ca }), 'asesor_sin_acceso_a_la_linea'],
    ];
    for (const [{ service, tx }, reason] of cases) {
      await expect(service.applyAssigneeFromOne({ cycleId: 5, advisorEmail: 'b@mali.pe' }))
        .resolves.toEqual({ changed: false, reason });
      expect(tx.education_lead_cycles.update).not.toHaveBeenCalled();
    }
  });

  it('la línea del último chat manda también con relaxProgramCheck', async () => {
    const { service, tx } = setup({ assigned_user_id: null, closed_at: null }, { id: 9 },
      { program: 'ca', lineId: 52, scope: { lineMode: 'restricted', lineIds: [1], categorySlugs: ['ca'] } });
    await expect(service.applyAssigneeFromOne({ cycleId: 5, advisorEmail: 'b@mali.pe', relaxProgramCheck: true }))
      .resolves.toEqual({ changed: false, reason: 'asesor_sin_acceso_a_la_linea' });
    expect(tx.education_lead_cycles.update).not.toHaveBeenCalled();
  });

  it('acepta la línea del equipo que dejó (devolver el lead tras una cobertura)', async () => {
    const { service } = setup({ assigned_user_id: 3, closed_at: null }, { id: 9 },
      { program: 'ca', lineId: 7, scope: { lineMode: 'restricted', lineIds: [1], exitLineIds: [7], categorySlugs: ['ep'] } });
    await expect(service.applyAssigneeFromOne({ cycleId: 5, advisorEmail: 'b@mali.pe' })).resolves.toEqual({ changed: true });
  });

  it('acepta al coordinador que tiene la línea incluida a mano (La Molina)', async () => {
    const { service } = setup({ assigned_user_id: 3, closed_at: null }, { id: 27, role_slug: 'coordinador' },
      { program: 'ca', lineId: 52, included: [52], scope: { lineMode: 'restricted', lineIds: [52], categorySlugs: ['ca'] } });
    await expect(service.applyAssigneeFromOne({ cycleId: 5, advisorEmail: 'ezurita@mali.pe' })).resolves.toEqual({ changed: true });
  });

  it('puente chat: con relaxProgramCheck y sin chat tampoco asigna lo que no puede abrir (categoría fuera de su acceso)', async () => {
    const { service, tx } = setup({ assigned_user_id: null, closed_at: null }, { id: 9 },
      { program: 'ep', scope: { lineMode: 'restricted', lineIds: [1], categorySlugs: ['ca'] } });
    await expect(service.applyAssigneeFromOne({
      cycleId: 5, advisorEmail: 'b@mali.pe', relaxProgramCheck: true,
    })).resolves.toEqual({ changed: false, reason: 'asesor_sin_acceso_al_programa' });
    expect(tx.education_lead_cycles.update).not.toHaveBeenCalled();
  });

  it('puente chat: sin chat asigna si la categoría sí está en su acceso', async () => {
    const { service } = setup({ assigned_user_id: null, closed_at: null }, { id: 9 },
      { program: 'ca', scope: { lineMode: 'restricted', lineIds: [1], categorySlugs: ['ca'] } });
    await expect(service.applyAssigneeFromOne({
      cycleId: 5, advisorEmail: 'b@mali.pe', relaxProgramCheck: true,
    })).resolves.toEqual({ changed: true });
  });
});
