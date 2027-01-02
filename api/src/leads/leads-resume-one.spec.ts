import { LeadsController } from './leads.controller';

describe('POST /leads/one/cycle/resume', () => {
  const user = { id: 7, email: 'ana@example.test' } as never;
  const setup = (advisor: string | null) => {
    const workflow = {
      assertCanWorkCycle: jest.fn().mockResolvedValue(undefined),
      cycleAdvisorEmail: jest.fn().mockResolvedValue(advisor),
      labelsForOne: jest.fn().mockResolvedValue({ stage_label: 'Contactado' }),
    };
    const one = {
      assignByWaCycle: jest.fn().mockResolvedValue({}),
      cycleSummary: jest.fn().mockResolvedValue({ cycle: { stage_slug: 'contactado', advisor_email: advisor, can_resume: false } }),
    };
    const controller: LeadsController = Object.assign(Object.create(LeadsController.prototype), {
      educationWorkflow: workflow, maliOnePayments: one,
    });
    return { controller, workflow, one };
  };

  it('ONE reabre el ciclo para el asesor del chat, sin quitárselo a otro', async () => {
    const { controller, workflow, one } = setup('ana@example.test');
    const result = await controller.resumeOneCycle(user, { waCycleId: 55 });
    expect(workflow.assertCanWorkCycle).toHaveBeenCalledWith(user, 55);
    expect(one.assignByWaCycle).toHaveBeenCalledWith(expect.objectContaining({
      waCycleId: 55, advisorEmail: 'ana@example.test', actorEmail: 'ana@example.test', claimOnly: true,
    }));
    expect(result).toMatchObject({ data: { cycle: { can_resume: false, stage_label: 'Contactado' } } });
  });

  it('sin asesor en el chat pide asignarlo', async () => {
    const { controller, one } = setup(null);
    await expect(controller.resumeOneCycle(user, { waCycleId: 55 })).rejects.toThrow(/Asigna un asesor/);
    expect(one.assignByWaCycle).not.toHaveBeenCalled();
  });
});
