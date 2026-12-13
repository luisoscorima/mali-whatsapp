import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

/**
 * Aditivo: tras captación WA, vincula ciclo a oportunidad comercial nativa en ONE.
 * Si ONE cae, el chat sigue. Prospectia escribe directo a ONE (no vía este puente).
 */
@Injectable()
export class MaliOneOpportunityLinkService {
  private readonly logger = new Logger(MaliOneOpportunityLinkService.name);

  constructor(private readonly config: AppConfigService) {}

  private configured(): { base: string; token: string } | null {
    const base = this.config.maliOneApiBaseUrl;
    const token = this.config.maliOneCrmEducacionServiceToken;
    if (!base || !token) return null;
    return { base, token };
  }

  async tryLinkCycle(input: {
    waCycleId: number;
    waContactId?: number;
    phone?: string | null;
    email?: string | null;
    /** BSUID: contactos con @usuario pueden no tener teléfono. */
    whatsappUserId?: string | null;
    dni?: string | null;
    markInbound?: boolean;
    category?: string;
  }): Promise<{ linked: boolean } | null> {
    if (!Number.isInteger(input.waCycleId) || input.waCycleId < 1) return null;
    const cfg = this.configured();
    if (!cfg) return null;
    const phone = String(input.phone ?? '').trim();
    const email = String(input.email ?? '').trim().toLowerCase();
    const waUserId = String(input.whatsappUserId ?? '').trim();
    const documentId = String(input.dni ?? '').trim();
    if (!phone && !email && !waUserId && !documentId && !input.waContactId) return null;
    const url = `${cfg.base}/api/crm-educacion/internal/opportunities/link-cycle`;
    const body = {
      category: input.category,
      waCycleId: input.waCycleId,
      waContactId: input.waContactId,
      phone: phone || undefined,
      email: email || undefined,
      waUserId: waUserId || undefined,
      documentId: documentId || undefined,
      markInbound: input.markInbound !== false,
    };
    const attempt = async (): Promise<{ linked: boolean } | null> => {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'x-crm-educacion-service-token': cfg.token,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        this.logger.warn(
          `ONE opportunity link-cycle HTTP ${res.status}: ${text.slice(0, 200)}`,
        );
        return null;
      }
      const json = (await res.json()) as { linked?: boolean };
      return { linked: Boolean(json.linked) };
    };
    try {
      const first = await attempt();
      if (first) return first;
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      return await attempt();
    } catch (err) {
      this.logger.warn(
        `ONE opportunity link-cycle falló: ${err instanceof Error ? err.message : err}`,
      );
      try {
        await new Promise((resolve) => setTimeout(resolve, 1_200));
        return await attempt();
      } catch (retryErr) {
        this.logger.warn(
          `ONE opportunity link-cycle retry falló: ${retryErr instanceof Error ? retryErr.message : retryErr}`,
        );
        return null;
      }
    }
  }
}
