import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

/**
 * Proxy asesor → MALI ONE lookup/associate de códigos Treasury.
 * Aditivo: si ONE no está configurado o cae, el chat sigue; solo falla esta acción.
 */
@Injectable()
export class MaliOnePaymentService {
  private readonly logger = new Logger(MaliOnePaymentService.name);

  constructor(private readonly config: AppConfigService) {}

  private assertConfigured(): { base: string; token: string } {
    const base = this.config.maliOneApiBaseUrl;
    const token = this.config.maliOneCrmEducacionServiceToken;
    if (!base || !token) {
      throw new ServiceUnavailableException(
        'Lookup de pagos no configurado (MALI_ONE_API_URL / MALI_ONE_CRM_EDUCACION_SERVICE_TOKEN)',
      );
    }
    return { base, token };
  }

  async lookup(code: string, provider?: string): Promise<unknown> {
    const q = String(code ?? '').trim();
    if (q.length < 4) throw new BadRequestException('Código demasiado corto');
    const { base, token } = this.assertConfigured();
    const qs = new URLSearchParams({ code: q });
    if (provider && provider !== 'all') qs.set('provider', provider);
    const url = `${base}/api/crm-educacion/internal/payments/lookup?${qs}`;
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'x-crm-educacion-service-token': token,
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new BadRequestException(
          text || `ONE lookup HTTP ${res.status}`,
        );
      }
      return res.json();
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof ServiceUnavailableException) {
        throw err;
      }
      this.logger.warn(`ONE payment lookup falló: ${err instanceof Error ? err.message : err}`);
      throw new ServiceUnavailableException(
        'No se pudo validar el código (MALI ONE / Treasury no disponible)',
      );
    }
  }

  async paymentLink(waCycleId: number): Promise<{
    payment_link: {
      saleId: string;
      waCycleId: number;
      status: 'reportado' | 'parcial' | 'pagado' | 'revertido';
      code: string | null;
    } | null;
  } | null> {
    if (!Number.isInteger(waCycleId) || waCycleId < 1) {
      throw new BadRequestException('waCycleId inválido');
    }
    const { base, token } = this.assertConfigured();
    const url = `${base}/api/crm-educacion/internal/sales/by-cycle/${waCycleId}`;
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'x-crm-educacion-service-token': token,
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new BadRequestException(
          text || `ONE sale-link HTTP ${res.status}`,
        );
      }
      return res.json() as Promise<{
        payment_link: {
          saleId: string;
          waCycleId: number;
          status: 'reportado' | 'parcial' | 'pagado' | 'revertido';
          code: string | null;
        } | null;
      }>;
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof ServiceUnavailableException) {
        throw err;
      }
      this.logger.warn(
        `ONE payment link falló: ${err instanceof Error ? err.message : err}`,
      );
      throw new ServiceUnavailableException(
        'No se pudo consultar el vínculo de pago (MALI ONE)',
      );
    }
  }

  /** Panel junto al chat: el ciclo según ONE (etapa, asesor, próxima tarea, captación, pago y enlace a la ficha). */
  async cycleSummary(waCycleId: number): Promise<{ cycle: Record<string, unknown> & {
    stage_slug: string; advisor_email: string | null; cover_email?: string | null; ficha_url: string | null;
  } | null }> {
    const { base, token } = this.assertConfigured();
    const url = `${base}/api/crm-educacion/internal/cycles/by-wa/${waCycleId}`;
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'x-crm-educacion-service-token': token },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<{ cycle: Record<string, unknown> & {
        stage_slug: string; advisor_email: string | null; ficha_url: string | null;
      } | null }>;
    } catch (err) {
      this.logger.warn(`ONE ciclo ${waCycleId} falló: ${err instanceof Error ? err.message : err}`);
      throw new ServiceUnavailableException('No se pudo consultar MALI ONE');
    }
  }

  complete(input: { waCycleId: number; participantId: string; actorEmail: string }) {
    return this.postPayment('complete', input);
  }

  async associate(input: {
    participantId?: string;
    waCycleId: number;
    waContactId?: number;
    transactionCode?: string;
    amountAgreed: number;
    withoutTreasuryMethod?: string;
    paidOn?: string;
    note?: string;
    correctedFromId?: string;
    newPurchase?: boolean;
    item?: object;
    lines?: object[];
    proofImage?: string;
    vouchers?: object[];
    proofUrl?: string;
    actorEmail?: string;
    receiptType?: 'boleta' | 'factura';
    receiptToContact?: boolean;
    invoiceRuc?: string;
    invoiceName?: string;
    /** Completa en ONE los datos que falten del contacto. */
    contact?: { name?: string | null; lastName?: string | null; email?: string | null; documentId?: string | null };
  }): Promise<unknown> {
    return this.postPayment('associate', input);
  }

  options(input: object) {
    return this.postPayment('options', input);
  }

  /** Puente: titular desde el chat → ONE (persona+programa). */
  async assignByWaCycle(input: {
    waCycleId: number;
    advisorEmail: string;
    actorEmail: string;
    reason?: string;
    claimOnly?: boolean;
    /** Coordinación vio quién ya contactó al lead y confirma el cambio, con motivo. */
    confirmContacted?: boolean;
  }): Promise<unknown> {
    if (!Number.isInteger(input.waCycleId) || input.waCycleId < 1) {
      throw new BadRequestException('waCycleId inválido');
    }
    const { base, token } = this.assertConfigured();
    const url = `${base}/api/crm-educacion/internal/cycles/by-wa/${input.waCycleId}/assign`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'x-crm-educacion-service-token': token,
        },
        body: JSON.stringify({
          advisor_email: input.advisorEmail,
          actor_email: input.actorEmail,
          reason: input.reason,
          claim_only: input.claimOnly === true,
          confirm_contacted: input.confirmContacted === true,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let body: unknown = text || `ONE assign HTTP ${res.status}`;
        try { body = JSON.parse(text); } catch { /* texto plano */ }
        if (res.status === 404) {
          throw new BadRequestException(
            typeof body === 'object' && body && 'message' in body
              ? String((body as { message: unknown }).message)
              : 'No hay ciclo en MALI ONE para asignar',
          );
        }
        // Quien solo toma un chat no puede confirmar el cambio: recibe el aviso, sin el código que abre la confirmación.
        if (input.claimOnly && typeof body === 'object' && body && 'message' in body) {
          throw new BadRequestException(String((body as { message: unknown }).message));
        }
        throw new BadRequestException(body as string | Record<string, unknown>);
      }
      return res.json();
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof ServiceUnavailableException) {
        throw err;
      }
      this.logger.warn(`ONE assign falló: ${err instanceof Error ? err.message : err}`);
      throw new ServiceUnavailableException(
        'No se pudo asignar el asesor (MALI ONE no disponible)',
      );
    }
  }

  private async postPayment(action: 'options' | 'associate' | 'complete', input: object) {
    const { base, token } = this.assertConfigured();
    const url = `${base}/api/crm-educacion/internal/payments/${action}`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'x-crm-educacion-service-token': token,
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        // ONE responde { message, code?, missing_fields? }: se reenvía tal cual para que el asesor lo lea.
        let body: unknown = text || `ONE associate HTTP ${res.status}`;
        try { body = JSON.parse(text); } catch { /* texto plano */ }
        throw new BadRequestException(body as string | Record<string, unknown>);
      }
      return res.json();
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof ServiceUnavailableException) {
        throw err;
      }
      this.logger.warn(`ONE payment associate falló: ${err instanceof Error ? err.message : err}`);
      throw new ServiceUnavailableException(
        'No se pudo reportar el pago (MALI ONE no disponible)',
      );
    }
  }
}
