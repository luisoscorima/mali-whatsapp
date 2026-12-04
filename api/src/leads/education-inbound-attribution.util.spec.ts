import {
  extractInboundReplyToWaMessageId,
  resolveEducationInboundAttribution,
} from './education-inbound-attribution.util';

describe('education inbound attribution', () => {
  it('un solo ciclo abierto sin evidencia de reply → NO reset', () => {
    const decided = resolveEducationInboundAttribution({
      openCycleId: 99,
      replyToWaMessageId: null,
      followupCycleId: null,
    });
    expect(decided.attribution).toBe('ambiguous');
    expect(decided.clearCycleLink).toBe(false);
    expect(decided.waCycleId).toBeNull();
    expect(decided.reason).toBe('single_open_cycle_without_reply_evidence');
  });

  it('reply a seguimiento con waCycleId → sí reset del ciclo correcto', () => {
    const decided = resolveEducationInboundAttribution({
      openCycleId: 99,
      replyToWaMessageId: 'wamid.followup.1',
      followupCycleId: 42,
    });
    expect(decided.attribution).toBe('clear');
    expect(decided.clearCycleLink).toBe(true);
    expect(decided.waCycleId).toBe(42);
    expect(decided.reason).toBe('reply_to_followup');
  });

  it('opportunityId explícito autoriza atribución clara', () => {
    const decided = resolveEducationInboundAttribution({
      explicitOpportunityId: 'opp-1',
      explicitWaCycleId: 7,
      openCycleId: 99,
    });
    expect(decided.clearCycleLink).toBe(true);
    expect(decided.opportunityId).toBe('opp-1');
    expect(decided.waCycleId).toBe(7);
  });

  it('extrae context.id del payload Meta', () => {
    expect(
      extractInboundReplyToWaMessageId({ context: { id: 'wamid.quoted' } }),
    ).toBe('wamid.quoted');
    expect(extractInboundReplyToWaMessageId({ text: { body: 'hola' } })).toBeNull();
  });
});
