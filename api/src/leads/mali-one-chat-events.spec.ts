import { MaliOneChannelEventService } from './mali-one-channel-event.service';

describe('WA → ONE chat events', () => {
  it('encola plantilla de seguimiento con waCycleId y preserveOwner', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const service = new MaliOneChannelEventService(
      { maliOneApiBaseUrl: null, maliOneCrmEducacionServiceToken: null } as never,
      { commercial_channel_outbox: { upsert, findMany: jest.fn() } } as never,
    );
    await service.enqueue({
      eventId: 'wa.template.followup:wamid.1',
      eventType: 'wa.template.followup',
      payload: {
        waCycleId: 99,
        messageId: 'wamid.1',
        actorEmail: 'asesor@mali.pe',
        preserveOwner: true,
      },
    });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { event_id: 'wa.template.followup:wamid.1' },
        create: expect.objectContaining({
          event_type: 'wa.template.followup',
          payload: expect.objectContaining({
            waCycleId: 99,
            preserveOwner: true,
          }),
        }),
      }),
    );
  });

  it('encola inbound con clearCycleLink para reset de intentos', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const service = new MaliOneChannelEventService(
      { maliOneApiBaseUrl: null, maliOneCrmEducacionServiceToken: null } as never,
      { commercial_channel_outbox: { upsert, findMany: jest.fn() } } as never,
    );
    await service.enqueue({
      eventId: 'wa.message.inbound:wamid.2',
      eventType: 'wa.message.inbound',
      payload: {
        waCycleId: 99,
        clearCycleLink: true,
        attribution: 'clear',
        preserveOwner: true,
      },
    });
    expect(upsert.mock.calls[0][0].create.payload.clearCycleLink).toBe(true);
    expect(upsert.mock.calls[0][0].create.payload.preserveOwner).toBe(true);
  });

  it('encola ambiguo sin clearCycleLink cuando no hay evidencia de vínculo', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const service = new MaliOneChannelEventService(
      { maliOneApiBaseUrl: null, maliOneCrmEducacionServiceToken: null } as never,
      { commercial_channel_outbox: { upsert, findMany: jest.fn() } } as never,
    );
    await service.enqueue({
      eventId: 'wa.message.inbound:wamid.3',
      eventType: 'wa.message.ambiguous',
      payload: {
        clearCycleLink: false,
        attribution: 'ambiguous',
        attributionReason: 'single_open_cycle_without_reply_evidence',
        opportunityCandidates: [99],
        preserveOwner: true,
      },
    });
    expect(upsert.mock.calls[0][0].create.event_type).toBe('wa.message.ambiguous');
    expect(upsert.mock.calls[0][0].create.payload.clearCycleLink).toBe(false);
  });
});
