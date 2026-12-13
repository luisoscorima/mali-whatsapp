import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Client } from 'pg';
import type { Prisma } from '@prisma/client';
import { arrivalEventId } from './education-arrival-event.util';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Outbox shadow hacia MALI ONE (EducacionChannelEvent).
 * Aditivo: no escribe etapa/assign en ONE; fallo no tumba gestión WA.
 */
@Injectable()
export class MaliOneChannelEventService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MaliOneChannelEventService.name);
  private authorityLogged = false;

  private timer?: ReturnType<typeof setInterval>;
  private draining = false;
  /** Llegó un aviso mientras se enviaba: se vuelve a vaciar al terminar. */
  private again = false;
  private stopped = false;
  private listener?: Client;

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    // Envío inmediato por aviso de Postgres; la vuelta cada 30 s es solo el respaldo si el aviso se pierde.
    this.timer = setInterval(() => { void this.drain(); }, 30_000);
    this.timer.unref();
    void this.listen();
    void this.drain();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    void this.listener?.end().catch(() => undefined);
  }

  /** LISTEN commercial_channel_outbox: el trigger avisa al confirmar cada evento nuevo. */
  private async listen(): Promise<void> {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString || this.stopped || !this.configured()) return;
    const client = new Client({ connectionString });
    let retried = false;
    const retry = () => {
      if (retried || this.stopped) return;
      retried = true;
      client.removeAllListeners();
      void client.end().catch(() => undefined);
      setTimeout(() => { void this.listen(); }, 5_000).unref();
    };
    client.on('notification', () => { void this.drain(); });
    client.on('error', retry);
    client.on('end', retry);
    try {
      await client.connect();
      await client.query('LISTEN commercial_channel_outbox');
      this.listener = client;
    } catch (err) {
      this.logger.warn(`Aviso del outbox no conectó: ${err instanceof Error ? err.message : err}`);
      retry();
    }
  }

  /** At-least-once delivery. ONE deduplicates event_id; no history is deleted. */
  async drain(): Promise<void> {
    if (this.stopped || !this.configured()) return;
    if (this.draining) { this.again = true; return; }
    this.draining = true;
    this.again = false;
    let failed = false;
    try {
      const rows = await this.prisma.commercial_channel_outbox.findMany({
        where: { delivered_at: null },
        orderBy: [{ attempts: 'asc' }, { id: 'asc' }],
        take: 25,
      });
      for (const row of rows) {
        if (this.stopped) break;
        const result = await this.tryEmit({
          eventId: row.event_id, eventType: row.event_type,
          occurredAt: row.occurred_at,
          payload: row.payload as Record<string, unknown>,
        });
        await this.prisma.commercial_channel_outbox.updateMany({
          where: { id: row.id, delivered_at: null },
          data: {
            attempts: { increment: 1 },
            ...(result?.ok
              ? { delivered_at: new Date(), last_error: null }
              : { last_error: 'Delivery failed; retained for retry' }),
          },
        });
        // Back off an unavailable ONE until the next poll.
        if (!result?.ok) { failed = true; break; }
      }
      // Tanda llena: puede haber más esperando.
      if (rows.length === 25) this.again = true;
    } catch (err) {
      this.logger.warn(`Shadow outbox: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.draining = false;
      // Si ONE no respondió, se espera a la siguiente vuelta en vez de reintentar en bucle.
      if (this.again && !failed && !this.stopped) void this.drain();
    }
  }

  private configured(): { base: string; token: string } | null {
    const base = this.config.maliOneApiBaseUrl;
    const token = this.config.maliOneCrmEducacionServiceToken;
    if (!base || !token) return null;
    return { base, token };
  }

  /** Lectura informativa; no cambia el escritor comercial (sigue WA). */
  async logCommercialAuthorityOnce(): Promise<void> {
    if (this.authorityLogged) return;
    const cfg = this.configured();
    if (!cfg) return;
    this.authorityLogged = true;
    try {
      const res = await fetch(`${cfg.base}/api/crm-educacion/internal/commercial-authority`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'x-crm-educacion-service-token': cfg.token,
        },
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) {
        this.logger.warn(`commercial-authority HTTP ${res.status}`);
        return;
      }
      const body = (await res.json()) as {
        authority?: string;
        wa_ux?: string;
        wa_channels_pending?: string[];
      };
      this.logger.log(
        `ONE commercial-authority=${body.authority ?? '?'} wa_ux=${body.wa_ux ?? '?'} pending=${(body.wa_channels_pending ?? []).join(',')}`,
      );
    } catch (err) {
      this.logger.warn(
        `commercial-authority falló: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  /**
   * Encola hecho comercial hacia ONE (outbox at-least-once).
   * Usado por Meta/TikTok leadgen y acciones de mensajería.
   */
  async enqueue(input: {
    eventId: string;
    eventType: string;
    occurredAt?: Date;
    payload: Record<string, unknown>;
    /** Formulario que puede tener ya su llegada de Educación en la cola. */
    originId?: number;
  }, tx?: Prisma.TransactionClient): Promise<void> {
    try {
      const outbox = (tx ?? this.prisma).commercial_channel_outbox;
      if (input.originId && await outbox.findUnique({
        where: { event_id: arrivalEventId('educacion', `origin:${input.originId}`) },
        select: { id: true },
      })) return;
      await outbox.upsert({
        where: { event_id: input.eventId },
        create: {
          event_id: input.eventId,
          event_type: input.eventType,
          occurred_at: input.occurredAt ?? new Date(),
          payload: input.payload as object,
        },
        update: {},
      });
      // El trigger avisa después del commit. Nunca hacer HTTP dentro de la transacción.
      if (!tx) void this.drain();
    } catch (err) {
      if (tx) throw err;
      this.logger.warn(
        `enqueue outbox ${input.eventId}: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  async tryEmit(input: {
    eventId: string;
    eventType: string;
    occurredAt?: Date;
    payload: Record<string, unknown>;
  }): Promise<{ ok: boolean } | null> {
    const cfg = this.configured();
    if (!cfg) return null;
    void this.logCommercialAuthorityOnce();
    const url = `${cfg.base}/api/crm-educacion/internal/channel-events`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'x-crm-educacion-service-token': cfg.token,
        },
        body: JSON.stringify({
          eventId: input.eventId,
          eventType: input.eventType,
          occurredAt: (input.occurredAt ?? new Date()).toISOString(),
          payload: input.payload,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        this.logger.warn(
          `ONE channel-event HTTP ${res.status}: ${text.slice(0, 200)}`,
        );
        return null;
      }
      return { ok: true };
    } catch (err) {
      this.logger.warn(
        `ONE channel-event falló: ${err instanceof Error ? err.message : err}`,
      );
      return null;
    }
  }
}
