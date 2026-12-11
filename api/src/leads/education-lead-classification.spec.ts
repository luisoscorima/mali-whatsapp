import { classifyEducationIntake, EDUCATION_LEAD_WINDOW_MS, educationWindowMs } from './education-lead-classification.util';

describe('education lead 60-day classification', () => {
  const occurredAt = new Date('2026-09-23T12:00:00.000Z');

  it('opens a cycle only after more than 60 days without a customer interaction', () => {
    expect(classifyEducationIntake({ occurredAt }).classification).toBe('new');
    expect(classifyEducationIntake({ occurredAt }).assignmentRule).toBe('new_number');
    expect(classifyEducationIntake({
      occurredAt,
      previousInteractionAt: new Date(occurredAt.getTime() - EDUCATION_LEAD_WINDOW_MS),
    }).classification).toBe('duplicate');
    expect(classifyEducationIntake({
      occurredAt,
      previousInteractionAt: new Date(occurredAt.getTime() - EDUCATION_LEAD_WINDOW_MS),
    }).assignmentRule).toBe('same_advisor');
    expect(classifyEducationIntake({
      occurredAt,
      previousInteractionAt: new Date(occurredAt.getTime() - EDUCATION_LEAD_WINDOW_MS - 1),
    }).classification).toBe('new');
    expect(classifyEducationIntake({
      occurredAt,
      previousInteractionAt: new Date(occurredAt.getTime() - EDUCATION_LEAD_WINDOW_MS - 1),
    }).assignmentRule).toBe('reassignable');
  });

  it('treats a return one month after a new cycle as duplicate', () => {
    const returnAt = new Date(occurredAt.getTime() - 30 * 24 * 60 * 60 * 1000);
    expect(classifyEducationIntake({
      occurredAt: returnAt,
      previousInteractionAt: new Date(returnAt.getTime() - 180 * 24 * 60 * 60 * 1000),
    }).classification).toBe('new');
    expect(classifyEducationIntake({
      occurredAt,
      previousInteractionAt: returnAt,
    }).classification).toBe('duplicate');
  });

  it('opens a new opportunity after a closed or lost previous cycle', () => {
    // convertido sin closed_at + >60d: nuevo por ventana (venta abierta stale).
    expect(classifyEducationIntake({
      occurredAt,
      previousStatusSlug: 'convertido',
      previousInteractionAt: new Date(occurredAt.getTime() - 120 * 24 * 60 * 60 * 1000),
    })).toEqual({
      classification: 'new',
      assignmentRule: 'reassignable',
      conflictReason: null,
    });
    expect(classifyEducationIntake({
      occurredAt,
      previousStatusSlug: 'no_interesado',
      previousClosedAt: new Date(occurredAt.getTime() - 10 * 24 * 60 * 60 * 1000),
      previousInteractionAt: new Date(occurredAt.getTime() - 10 * 24 * 60 * 60 * 1000),
    })).toEqual({
      classification: 'new',
      assignmentRule: 'reassignable',
      conflictReason: null,
    });
  });

  it('keeps venta_exitosa open (awaiting payment) as duplicate within the window', () => {
    expect(classifyEducationIntake({
      occurredAt,
      previousStatusSlug: 'venta_exitosa',
      previousInteractionAt: new Date(occurredAt.getTime() - 5 * 24 * 60 * 60 * 1000),
    })).toEqual({
      classification: 'duplicate',
      assignmentRule: 'same_advisor',
      conflictReason: null,
    });
    expect(classifyEducationIntake({
      occurredAt,
      previousStatusSlug: 'venta_exitosa',
      previousClosedAt: new Date(occurredAt.getTime() - 5 * 24 * 60 * 60 * 1000),
      previousInteractionAt: new Date(occurredAt.getTime() - 5 * 24 * 60 * 60 * 1000),
    })).toEqual({
      classification: 'new',
      assignmentRule: 'reassignable',
      conflictReason: null,
    });
  });

  it('el plazo depende del programa: EP 60 días, CA y otros 30', () => {
    const day = 24 * 60 * 60 * 1000;
    const after = (days: number, slug: string) => classifyEducationIntake({
      occurredAt, previousInteractionAt: new Date(occurredAt.getTime() - days * day), windowMs: educationWindowMs(slug),
    }).classification;
    expect(after(31, 'ca')).toBe('new');
    expect(after(29, 'ca')).toBe('duplicate');
    expect(after(31, 'norte')).toBe('new');
    expect(after(31, 'ep')).toBe('duplicate');
    expect(after(61, 'ep')).toBe('new');
  });
});
