import { EducationLeadWorkflowService } from './education-lead-workflow.service';

describe('Asesor decidido en MALI ONE', () => {
  function setup(cycle: { assigned_user_id: number | null; closed_at: Date | null }, advisor: { id: number } | null) {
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
      education_lead_cycles: { findUnique: jest.fn().mockResolvedValue({ contact_id: 10, area: 'educacion' }) },
      users: { findFirst: jest.fn().mockResolvedValue(advisor) },
      $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    };
    return { service: new EducationLeadWorkflowService(prisma as never), tx };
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

  it('no escribe: mismo asesor, ciclo cerrado o asesor que no existe en WA', async () => {
    const cases: Array<[ReturnType<typeof setup>, string]> = [
      [setup({ assigned_user_id: 9, closed_at: null }, { id: 9 }), 'sin_cambio'],
      [setup({ assigned_user_id: 3, closed_at: new Date() }, { id: 9 }), 'ciclo_cerrado'],
      [setup({ assigned_user_id: 3, closed_at: null }, null), 'asesor_no_existe_en_wa'],
    ];
    for (const [{ service, tx }, reason] of cases) {
      await expect(service.applyAssigneeFromOne({ cycleId: 5, advisorEmail: 'b@mali.pe' }))
        .resolves.toEqual({ changed: false, reason });
      expect(tx.education_lead_cycles.update).not.toHaveBeenCalled();
    }
  });
});
