import { buildCampaignCostSummary, estimateCategoryCost } from './campaign-pricing.util';

describe('campaign pricing evidence', () => {
  const campaign = {
    cost_amount: null,
    priced_at: new Date('2026-11-27T00:00:00Z'),
    campaign_payload: { templateSnapshot: { category: 'MARKETING' } },
  };

  it('uses the reported category for the charged messages only', () => {
    const totals = buildCampaignCostSummary({
      ...campaign,
      pricing_known_count: 2,
      pricing_regular_count: 1,
      pricing_regular_category: 'utility',
    }, 3);
    expect(totals).toMatchObject({
      ...estimateCategoryCost(1, 'utility', campaign.priced_at),
      sourceLabel: 'Estimación parcial (Perú)',
    });
  });

  it('distinguishes free, missing and reconciled pricing', () => {
    expect(buildCampaignCostSummary({
      ...campaign, pricing_known_count: 1, pricing_regular_count: 0,
    }, 1)).toMatchObject({ usdAmount: 0, sourceLabel: 'Sin cobro según Meta' });
    expect(buildCampaignCostSummary({
      ...campaign, pricing_known_count: 0,
    }, 1)).toMatchObject({ usdAmount: null, sourceLabel: 'Cobro por confirmar' });
    expect(buildCampaignCostSummary({
      ...campaign, cost_amount: 2, cost_currency: 'USD', cost_is_estimated: false,
    }, 1)).toMatchObject({ usdAmount: 2, sourceLabel: 'Meta WABA' });
  });
});
