/**
 * Atribución de inbound Educación → ONE.
 * Un solo ciclo abierto NO basta: hace falta evidencia inequívoca
 * (reply a seguimiento / opportunityId / waCycleId en contexto de plantilla).
 */

export type EducationInboundAttribution = {
  attribution: 'clear' | 'ambiguous';
  clearCycleLink: boolean;
  waCycleId: number | null;
  opportunityId?: string | null;
  reason: string;
};

function positiveInt(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Decide si el inbound puede reiniciar el contador del ciclo.
 * `followupCycleId` = ciclo del mensaje citado (plantilla/seguimiento), si hubo reply.
 * `openCycleId` = único ciclo abierto ligado a la conversación (informativo; no autoriza reset solo).
 */
export function resolveEducationInboundAttribution(input: {
  replyToWaMessageId?: string | null;
  followupCycleId?: number | null;
  explicitOpportunityId?: string | null;
  explicitWaCycleId?: number | null;
  openCycleId?: number | null;
}): EducationInboundAttribution {
  const explicitOpp = String(input.explicitOpportunityId ?? '').trim();
  if (explicitOpp) {
    return {
      attribution: 'clear',
      clearCycleLink: true,
      waCycleId: positiveInt(input.explicitWaCycleId) ?? positiveInt(input.followupCycleId),
      opportunityId: explicitOpp,
      reason: 'explicit_opportunity_id',
    };
  }

  const followupCycle = positiveInt(input.followupCycleId);
  if (input.replyToWaMessageId && followupCycle) {
    return {
      attribution: 'clear',
      clearCycleLink: true,
      waCycleId: followupCycle,
      opportunityId: null,
      reason: 'reply_to_followup',
    };
  }

  const explicitCycle = positiveInt(input.explicitWaCycleId);
  if (explicitCycle) {
    return {
      attribution: 'clear',
      clearCycleLink: true,
      waCycleId: explicitCycle,
      opportunityId: null,
      reason: 'explicit_wa_cycle_id',
    };
  }

  // Un solo ciclo abierto sin evidencia de vínculo → por clasificar (no reset).
  if (positiveInt(input.openCycleId)) {
    return {
      attribution: 'ambiguous',
      clearCycleLink: false,
      waCycleId: null,
      opportunityId: null,
      reason: 'single_open_cycle_without_reply_evidence',
    };
  }

  return {
    attribution: 'ambiguous',
    clearCycleLink: false,
    waCycleId: null,
    opportunityId: null,
    reason: 'no_open_cycle_or_evidence',
  };
}

export function extractInboundReplyToWaMessageId(
  record: Record<string, unknown> | null | undefined,
): string | null {
  const context = record?.context as { id?: unknown } | undefined;
  const id = context?.id;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}
