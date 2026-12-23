import { buildCampaignCostSummary } from './campaign-pricing.util';

describe('costo de una campaña', () => {
  const campaign = {
    cost_amount: null,
    priced_at: new Date('2026-11-27T00:00:00Z'),
    campaign_payload: { templateSnapshot: { category: 'UTILITY' } },
  };

  it('estima los entregados con la tarifa de su categoría en la fecha del envío', () => {
    const totals = buildCampaignCostSummary(campaign, 3);
    expect(totals.usdAmount).toBeCloseTo(0.09);
    expect(totals.penAmount).toBeCloseTo(0.2994);
    expect(totals.sourceLabel).toBe('Estimado de lista (Perú)');
    // Hasta el 30/09/2026 (hora de Lima) rige la tarifa anterior.
    const before = { ...campaign, priced_at: new Date('2026-10-01T04:59:59Z') };
    expect(buildCampaignCostSummary(before, 3).usdAmount).toBeCloseTo(0.06);
  });

  it('distingue sin entregados, sin datos y costo guardado', () => {
    expect(buildCampaignCostSummary(campaign, 0)).toMatchObject({
      usdAmount: 0,
      sourceLabel: 'Estimado de lista (Perú)',
    });
    expect(buildCampaignCostSummary(campaign, null)).toMatchObject({
      usdAmount: null,
      sourceLabel: 'Sin costo',
    });
    const stored = { ...campaign, cost_amount: 2, cost_currency: 'USD', cost_is_estimated: false };
    // Con tarifa conocida manda la tarifa; lo guardado se usa si la plantilla no tiene categoría.
    expect(buildCampaignCostSummary(stored, 1).usdAmount).toBe(0.03);
    expect(buildCampaignCostSummary({ ...stored, campaign_payload: {} }, 1)).toMatchObject({
      usdAmount: 2,
      sourceLabel: 'Meta WABA',
    });
  });
});
