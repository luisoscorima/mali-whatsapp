import { paymentImage } from '../conversations/chat-media.util';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ownerReview } from './education-owner-review';
import { upsertContactAttributeAuthoritative } from '../contacts/contact-attribute.util';
import { isMaliLine } from '../contacts/mali-line.util';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPermission } from '../auth/roles/has-permission';
import { PERMISSION } from '../auth/roles/permission-codes';
import {
  classifyEducationIntake,
  EDUCATION_LEAD_WINDOW_MS,
  educationWindowMs,
  isTerminalEducationStatusSlug,
} from './education-lead-classification.util';
import {
  ATTENTION_V1_SETTING_KEY,
  categorySlugOfCycle,
  cycleSegmentAccessWhere,
  exactCategoryCycleWhere,
  exactOpenCycleWhere,
  inactivityDeadlineFrom,
  isCommercialLeadChannel,
  isEducationAttentionArea,
} from './education-lead-context.util';
import { syncEducationLeadStatuses } from './education-lead-statuses';
import {
  educationManagementArea,
  educationProgramOf,
  educationWriteArea,
} from '../config/education-scope';
import { userWorksArea } from '../users/area-membership.where';
import {
  conversationAccessWhere,
  segmentAccessContactWhere,
} from '../config/business-scope';
import { chatLineIds, currentBusinessAccess } from '../business-model/business-access.context';
import { KEPT_STAGES } from '../business-model/kept-chats';
import { MaliOneOpportunityLinkService } from './mali-one-opportunity-link.service';
import { UserAreasService } from '../users/user-areas.service';
import { MaliOneChannelEventService } from './mali-one-channel-event.service';
import { educationArrivalEvent } from './education-arrival-event.util';
import { extractInboundSenderIdentity } from '../webhook/webhook-inbound.util';
import { cycleLastConversationSql, endLeadConversationLinks, projectLeadAssignee, withLeadCreateSavepoint } from './education-lead-lifecycle.util';
import { cursoFromOriginPayload } from './lead-curso.util';
import { formatAdvisorLabel } from '../users/advisor-label.util';
import {
  NEW_LEAD_ALERT_EVENT_TYPE,
  SLA_ALERT_EVENT_TYPE,
  isSlaBreached,
  latestStartTimeForBreach,
} from './education-lead-sla.util';
import { ensureEducationSlaAlertsSince } from './education-sla-config.loader';
import {
  isPaymentReportedStatusSlug,
  isSaleStatusSlug,
  statusClosesEducationCycle,
} from './education-lead-sale-ready.util';

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  );
}

const EDUCATION_AREAS = ['educacion'];
const SIXTY_DAYS_MS = EDUCATION_LEAD_WINDOW_MS;
const INBOUND_SESSION_MS = 24 * 60 * 60 * 1000;

function educationAreasOf(user: {
  area: string;
  user_areas: { area: string }[];
  memberships: {
    access_mode: string;
    include_general?: boolean;
    business_area: { slug: string };
    programs: { program: { slug: string; active: boolean } }[];
  }[];
}): string[] {
  const fromMembership = user.memberships.flatMap((membership) => {
    if (membership.business_area.slug !== 'educacion') return [];
    if (membership.access_mode === 'all' && membership.programs.length === 0) {
      return [...EDUCATION_AREAS];
    }
    const granted: string[] = [];
    if (membership.include_general) granted.push('educacion');
    if (membership.programs.some((grant) => grant.program.active)) {
      granted.push('educacion');
    }
    return granted;
  });
  return [...new Set([
    educationWriteArea(user.area),
    ...user.user_areas.map((item) => educationWriteArea(item.area)),
    ...fromMembership,
  ])].filter((area) => EDUCATION_AREAS.includes(area) || area === 'educacion');
}

/**
 * Contacto que tiene todas las palabras entre nombre, apellido, teléfono, correo, DNI, usuario y sus atributos de curso y sede.
 * Sin tildes ni mayúsculas (`search_text`). Un número escrito con espacios, guiones o + cuenta como una sola palabra;
 * con 9 dígitos o más valen los últimos 9.
 */
export function contactSearchWhere(q: string): Prisma.contactsWhereInput {
  const text = q.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const digits = text.replace(/\D/g, '');
  const words = digits && /^[\d\s+().-]+$/.test(text) ? [digits.slice(-9)] : text.split(/\s+/).filter(Boolean);
  return { AND: words.map((word) => ({ OR: [
    { search_text: { contains: word } },
    { contact_attributes: { some: { search_text: { contains: word } } } },
  ] })) };
}

// shortcut: con más coincidencias se filtra por texto en cada conteo (más lento); Postgres admite 32.767 parámetros por consulta.
const MAX_SEARCH_IDS = 5000;

/** Ids que coinciden, buscados una vez para no repetir la búsqueda de texto en cada conteo; null si son demasiados. */
export async function searchIds(find: (take: number) => Promise<Array<{ id: number }>>): Promise<number[] | null> {
  const rows = await find(MAX_SEARCH_IDS + 1);
  return rows.length > MAX_SEARCH_IDS ? null : rows.map((row) => row.id);
}

@Injectable()
export class EducationLeadWorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly oneOpportunityLink?: MaliOneOpportunityLinkService,
    private readonly oneEvents?: MaliOneChannelEventService,
    private readonly userAreas?: UserAreasService,
  ) {}

  private areas(area?: string): string[] {
    return this.leadScope(area).areas;
  }

  private leadScope(area?: string): { areas: string[]; program: string | null; onlyGeneral: boolean } {
    const selected = String(area ?? 'all').trim().toLowerCase() || 'all';
    if (selected === 'all') return { areas: [...EDUCATION_AREAS], program: null, onlyGeneral: false };
    if (selected === 'educacion') return { areas: ['educacion'], program: null, onlyGeneral: true };
    const program = educationProgramOf(selected);
    if (program) return { areas: [...EDUCATION_AREAS], program, onlyGeneral: false };
    throw new BadRequestException('Área de educación inválida');
  }

  private programOrLegacyFilter(program: string): Prisma.education_lead_entriesWhereInput {
    return { program: { is: { slug: program } } };
  }

  private programOrLegacyCycleFilter(program: string): Prisma.education_lead_cyclesWhereInput {
    return { program: { is: { slug: program } } };
  }

  async isAttentionV1Enabled(): Promise<boolean> {
    const row = await this.prisma.app_settings.findUnique({
      where: { area_key: { area: 'educacion', key: ATTENTION_V1_SETTING_KEY } },
      select: { value: true },
    });
    const value = String(row?.value ?? '').trim().toLowerCase();
    return value === '1' || value === 'true' || value === 'on';
  }

  /** Area + category (+ optional WhatsApp line) must match the caller's business access. */
  assertCanAccessLeadContext(
    user: AuthUser,
    cycle: {
      area: string;
      program_id?: number | null;
      program?: { slug?: string | null } | null;
    },
    lineId?: number | null,
  ): void {
    if (user.isMaster) return;
    const access = user.businessAccess;
    const activeArea = access?.canonicalArea ?? educationWriteArea(user.area);
    if (activeArea !== educationWriteArea(cycle.area)) {
      throw new ForbiddenException('No autorizado para el área de este lead');
    }
    if (access?.mode === 'restricted') {
      const category = categorySlugOfCycle(cycle);
      const extra = [...(access.exitCategorySlugs ?? []), ...(access.keptCategorySlugs ?? [])];
      if (access.categorySlugs && ![...access.categorySlugs, ...extra].includes(category)) {
        throw new ForbiddenException('No autorizado para esta categoría');
      }
    }
    if (
      access?.lineMode === 'restricted' &&
      lineId !== undefined &&
      (lineId === null || !chatLineIds(access).includes(lineId))
    ) {
      throw new ForbiddenException('No autorizado para esta línea');
    }
  }

  /** Nombres de mali-whatsapp para lo que ONE devuelve por correo y slug (panel junto al chat). */
  async labelsForOne(advisorEmail: string | null, stageSlug: string, coverEmail?: string | null) {
    const [advisor, stage, cover] = await Promise.all([
      advisorEmail ? this.prisma.users.findFirst({
        where: { email: { equals: advisorEmail, mode: 'insensitive' } },
        select: { email: true, first_name: true, last_name: true },
      }) : null,
      this.prisma.lead_status_definitions.findFirst({
        where: { area: 'educacion', slug: stageSlug }, select: { label: true },
      }),
      coverEmail ? this.prisma.users.findFirst({
        where: { email: { equals: coverEmail, mode: 'insensitive' } },
        select: { email: true, first_name: true, last_name: true },
      }) : null,
    ]);
    return {
      cover_label: cover ? formatAdvisorLabel(cover) : coverEmail ?? null,
      advisor_label: advisor ? formatAdvisorLabel(advisor) : advisorEmail,
      stage_label: stage?.label ?? stageSlug,
    };
  }

  async cycleAdvisorEmail(id: number): Promise<string | null> {
    const cycle = await this.prisma.education_lead_cycles.findUnique({
      where: { id }, select: { assigned_user: { select: { email: true } } },
    });
    return cycle?.assigned_user?.email ?? null;
  }

  /** Reportar pago y ver el ciclo de ONE: quien gestiona leads o el asesor asignado al ciclo. */
  async assertCanWorkCycle(user: AuthUser, id: number, contactId?: number): Promise<void> {
    if (!hasPermission(user, PERMISSION.LEADS_LIST)) {
      const own = await this.prisma.education_lead_cycles.count({ where: { id, OR: [
        { assigned_user_id: user.id },
        // Venta ya cerrada aquí: ONE le pasa el chat, el ciclo cerrado conserva a quien lo tenía.
        { closed_at: { not: null }, lead_status: { is: { slug: 'venta_exitosa' } },
          conversation_links: { some: { conversation: { assigned_user_id: user.id } } } },
      ] } });
      if (!own) throw new ForbiddenException('Solo el asesor asignado puede reportar el pago de este ciclo');
    }
    await this.assertCanAccessCycle(user, id, contactId);
  }

  async assertCanAccessCycle(user: AuthUser, id: number, contactId?: number): Promise<void> {
    const cycle = await this.prisma.education_lead_cycles.findUnique({
      where: { id, ...cycleSegmentAccessWhere() },
      select: {
        area: true,
        contact_id: true,
        person_id: true,
        program_id: true,
        program: { select: { slug: true } },
      },
    });
    if (!cycle) throw new NotFoundException('Ciclo no encontrado');
    this.assertCanAccessLeadContext(user, cycle);
    if (contactId !== undefined && contactId !== cycle.contact_id) {
      const contact = await this.prisma.contacts.findFirst({
        where: {
          id: contactId,
          area: cycle.area,
          person_id: cycle.person_id,
          ...segmentAccessContactWhere(),
        },
        select: { id: true },
      });
      if (!contact) throw new NotFoundException('Contacto no encontrado para este ciclo');
    }
  }

  async recordOrigin(originId: number): Promise<void> {
    const origin = await this.prisma.contact_origins.findUnique({ where: { id: originId } });
    if (!origin || !origin.contact_id || !EDUCATION_AREAS.includes(origin.area)) return;
    await this.recordEntry({
      area: origin.area, contactId: origin.contact_id, originId,
      channel: origin.channel, sourceKey: origin.source_key, sourceLabel: origin.source_label,
      eventKey: `origin:${origin.id}`, occurredAt: origin.first_seen_at,
      programId: origin.program_id,
    });
  }

  async recordInbound(input: {
    area: string; contactId: number | null; conversationId: number; messageId: number;
    originId?: number | null; occurredAt: Date;
    channel?: string; sourceKey?: string | null; sourceLabel?: string | null;
  }): Promise<void> {
    const writeArea = educationWriteArea(input.area);
    if (!input.contactId) return;
    if (!EDUCATION_AREAS.includes(input.area) && writeArea !== 'educacion') return;
    const conversation = await this.prisma.conversations.findUnique({
      where: { id: input.conversationId },
      select: { whatsapp_line: { select: { program_id: true } } },
    });
    const programId = conversation?.whatsapp_line?.program_id ?? null;
    const contact = await this.prisma.contacts.findUnique({
      where: { id: input.contactId },
      select: { person_id: true },
    });
    if (!contact) return;
    const channel = input.channel ?? 'organic_wa';
    const openWhere = exactOpenCycleWhere({
      personId: contact.person_id,
      area: writeArea,
      programId,
    });
    const historyWhere = exactCategoryCycleWhere({
      personId: contact.person_id,
      area: writeArea,
      programId,
    });
    const latestEntry = await this.prisma.education_lead_entries.findFirst({
      where: {
        contact_id: input.contactId,
        ...(programId != null ? { program_id: programId } : { program_id: null }),
      },
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
      select: { occurred_at: true, classification: true },
    });
    const openCycle = await this.prisma.education_lead_cycles.findFirst({
      where: openWhere,
      orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
      include: { lead_status: { select: { slug: true, is_terminal: true } } },
    });
    const historicalCycle = openCycle
      ? null
      : await this.prisma.education_lead_cycles.findFirst({
          where: historyWhere,
          orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
          include: { lead_status: { select: { slug: true, is_terminal: true } } },
        });
    const previousClosed =
      !openCycle &&
      Boolean(historicalCycle) &&
      (Boolean(historicalCycle?.closed_at) ||
        Boolean(historicalCycle?.lead_status?.is_terminal) ||
        isTerminalEducationStatusSlug(historicalCycle?.lead_status?.slug));
    // Ambiguous/organic after close: keep chat; only explicit commercial channels reopen.
    if (previousClosed && !isCommercialLeadChannel(channel)) {
      if (historicalCycle && !historicalCycle.closed_at) {
        await this.prisma.$transaction(async (tx) => {
          await tx.education_lead_cycles.update({
            where: { id: historicalCycle.id },
            data: {
              closed_at: input.occurredAt,
              close_reason: historicalCycle.close_reason ?? 'terminal_status',
              updated_at: new Date(),
            },
          });
          await endLeadConversationLinks(tx, historicalCycle.id, input.occurredAt);
        });
      }
      return;
    }
    const previousInbound = await this.prisma.chat_messages.findFirst({
      where: { conversation_id: input.conversationId, direction: 'inbound',
        id: { lt: input.messageId } },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      select: { created_at: true },
    });
    // One inbound session is one capture. Further messages still move the 60-day clock.
    const sameSession = Boolean(previousInbound &&
      input.occurredAt.getTime() - previousInbound.created_at.getTime() < INBOUND_SESSION_MS);
    const sameCapture = Boolean(latestEntry &&
      input.occurredAt.getTime() - latestEntry.occurred_at.getTime() < INBOUND_SESSION_MS);
    if (sameSession || sameCapture) {
      if (latestEntry?.classification !== 'conflict' && openCycle &&
          input.occurredAt > openCycle.last_interaction_at) {
        await this.prisma.education_lead_cycles.update({
          where: { id: openCycle.id },
          data: {
            last_interaction_at: input.occurredAt,
            inactivity_deadline_at: inactivityDeadlineFrom(input.occurredAt),
            first_inbound_at: openCycle.first_inbound_at ?? input.occurredAt,
            updated_at: new Date(),
          },
        });
      }
      if (openCycle) {
        await this.linkConversation(openCycle.id, input.conversationId);
      }
      return;
    }
    await this.recordEntry({
      area: writeArea, contactId: input.contactId, originId: input.originId ?? null,
      channel,
      sourceKey: input.sourceKey ?? null,
      sourceLabel: input.sourceLabel ?? 'WhatsApp orgánico',
      eventKey: `inbound:${input.messageId}`, occurredAt: input.occurredAt,
      programId,
      conversationId: input.conversationId,
    });
  }

  private async recordEntry(input: {
    area: string; contactId: number; originId: number | null;
    channel: string; sourceKey: string | null; sourceLabel: string | null;
    eventKey: string; occurredAt: Date; programId?: number | null;
    conversationId?: number | null;
  }): Promise<void> {
    const area = educationWriteArea(input.area);
    await this.prisma.$transaction(async (tx) => {
      const contact = await tx.contacts.findUnique({
        where: { id: input.contactId },
        select: {
          person_id: true, business_area_id: true,
          lead_status_id: true, lead_score: true,
        },
      });
      if (!contact) return null;
      const programKey = input.programId ?? 0;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${contact.person_id}::integer, ${programKey}::integer)`;
      const existing = await tx.education_lead_entries.findUnique({
        where: { area_event_key: { area, event_key: input.eventKey } },
      });
      if (existing) return null;
      const previous = await tx.education_lead_cycles.findFirst({
        where: {
          ...exactCategoryCycleWhere({
            personId: contact.person_id,
            area,
            programId: input.programId ?? null,
          }),
          started_at: { lte: input.occurredAt },
        },
        orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
        include: {
          lead_status: true,
          program: { select: { slug: true } },
          assigned_user: { select: { first_name: true, last_name: true, email: true } },
        },
      });
      const { classification: intakeClass, assignmentRule, conflictReason } = classifyEducationIntake({
        occurredAt: input.occurredAt,
        previousInteractionAt: previous?.last_interaction_at,
        previousStatusSlug: previous?.lead_status?.slug,
        previousClosedAt: previous?.closed_at,
        windowMs: educationWindowMs(previous?.program?.slug),
      });

      let cycleId = previous?.id ?? null;
      let classification = intakeClass;
      const attentionV1 = await this.isAttentionV1Enabled();
      // Flag off: never open a second concurrent opportunity; reuse the open cycle.
      if (
        classification === 'new' &&
        !attentionV1 &&
        previous &&
        !previous.closed_at
      ) {
        classification = 'duplicate';
      }
      // Forms without chat leave first_inbound_at null (response time N/A).
      const inboundEvidence = !isCommercialLeadChannel(input.channel);
      if (classification === 'new') {
        if (previous && !previous.closed_at) {
          await tx.education_lead_cycles.update({
            where: { id: previous.id },
            data: {
              closed_at: input.occurredAt,
              close_reason: previous.lead_status?.is_terminal ? 'terminal_status' : 'expired',
              updated_at: new Date(),
            },
          });
          await endLeadConversationLinks(tx, previous.id, input.occurredAt);
        }
        const status = await tx.lead_status_definitions.findFirst({
          where: { area: educationManagementArea(), is_default: true, active: true },
          select: { id: true },
        });
        let cycle: { id: number } | null = null;
        try {
          cycle = await withLeadCreateSavepoint(tx, () => tx.education_lead_cycles.create({
            data: {
              area,
              contact_id: input.contactId,
              person_id: contact.person_id,
              business_area_id: contact.business_area_id,
              program_id: input.programId ?? null,
              started_at: input.occurredAt,
              last_interaction_at: input.occurredAt,
              // Forms without chat: first_inbound_at stays null (response time N/A).
              first_inbound_at: inboundEvidence ? input.occurredAt : null,
              inactivity_deadline_at: inactivityDeadlineFrom(input.occurredAt),
              lead_status_id: status?.id ?? null,
              lead_score: null,
              // El asesor lo pone MALI ONE (asesor anterior de la persona o reparto); aquí nace sin asesor.
              assigned_user_id: null,
              requires_review: Boolean(previous),
            },
          }));
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          // Concurrent create lost the race: attach to the winning open cycle.
          const winner = await tx.education_lead_cycles.findFirst({
            where: exactOpenCycleWhere({
              personId: contact.person_id,
              area,
              programId: input.programId ?? null,
            }),
            orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
            select: { id: true, first_inbound_at: true, last_interaction_at: true },
          });
          if (!winner) throw error;
          classification = 'duplicate';
          cycleId = winner.id;
          if (input.occurredAt > winner.last_interaction_at) {
            await tx.education_lead_cycles.update({
              where: { id: winner.id },
              data: {
                last_interaction_at: input.occurredAt,
                inactivity_deadline_at: inactivityDeadlineFrom(input.occurredAt),
                ...(inboundEvidence
                  ? { first_inbound_at: winner.first_inbound_at ?? input.occurredAt }
                  : {}),
                updated_at: new Date(),
              },
            });
          }
        }
        if (cycle) {
          cycleId = cycle.id;
          await projectLeadAssignee(tx, cycle.id, null, new Date());
          if (attentionV1) {
            await tx.education_lead_alerts.create({
              data: {
                cycle_id: cycle.id,
                business_area_id: contact.business_area_id,
                program_id: input.programId ?? null,
                area,
                event_type: 'new_lead',
              },
            }).catch(() => undefined);
          }
        }
      } else if (classification === 'duplicate' && previous &&
          input.occurredAt > previous.last_interaction_at) {
        await tx.education_lead_cycles.update({
          where: { id: previous.id },
          data: {
            last_interaction_at: input.occurredAt,
            inactivity_deadline_at: inactivityDeadlineFrom(input.occurredAt),
            // Only real inbound evidence may fill first_inbound_at.
            ...(inboundEvidence
              ? { first_inbound_at: previous.first_inbound_at ?? input.occurredAt }
              : {}),
            updated_at: new Date(),
          },
        });
      }
      await tx.education_lead_entries.create({
        data: {
          area, contact_id: input.contactId, program_id: input.programId ?? null,
          origin_id: input.originId, cycle_id: cycleId,
          channel: input.channel, source_key: input.sourceKey, source_label: input.sourceLabel,
          event_key: input.eventKey, occurred_at: input.occurredAt,
          classification, assignment_rule: assignmentRule, conflict_reason: conflictReason,
          previous_assigned_user_id: previous?.assigned_user_id ?? null,
          previous_advisor_label: previous?.assigned_user ? formatAdvisorLabel(previous.assigned_user) : null,
          previous_status_label: previous?.lead_status?.label ?? null,
          previous_interaction_at: previous?.last_interaction_at ?? null,
        },
      });
      if (cycleId && input.conversationId) {
        const openLink = await tx.education_lead_conversation_links.findFirst({
          where: {
            cycle_id: cycleId,
            conversation_id: input.conversationId,
            unlinked_at: null,
          },
          select: { id: true },
        });
        if (!openLink) {
          await tx.education_lead_conversation_links.create({
            data: { cycle_id: cycleId, conversation_id: input.conversationId },
          });
        }
      }
      await this.enqueueArrival(tx, area, input.eventKey, input.conversationId ?? null);
    });
    await this.linkOneOpportunity(area, input.eventKey);
  }

  /**
   * Fase 4: reenvía a ONE las llegadas ya registradas, por tandas en orden de id (mismo evento que la fase 3).
   * Sin apply solo cuenta. Un reenvío no duplica: el outbox y ONE deduplican por event_id.
   */
  async backfillArrivalsToOne(opts: { after?: number; limit?: number; apply?: boolean }) {
    const after = Math.max(0, Math.trunc(opts.after ?? 0));
    const limit = Math.min(2000, Math.max(1, Math.trunc(opts.limit ?? 500)));
    const where = { id: { gt: after }, cycle_id: { not: null } };
    const [remaining, outboxPending] = await Promise.all([
      this.prisma.education_lead_entries.count({ where }),
      this.prisma.commercial_channel_outbox.count({ where: { delivered_at: null } }),
    ]);
    if (!opts.apply || !this.oneEvents) return { remaining, outbox_pending: outboxPending, enqueued: 0, next_after: after };
    const rows = await this.prisma.education_lead_entries.findMany({
      where, orderBy: { id: 'asc' }, take: limit, select: { id: true, area: true, event_key: true },
    });
    for (const row of rows) {
      await this.prisma.$transaction((tx) => this.enqueueArrival(tx, row.area, row.event_key, null));
    }
    void this.oneEvents.drain();
    return {
      remaining: remaining - rows.length, outbox_pending: outboxPending + rows.length,
      enqueued: rows.length, next_after: rows.at(-1)?.id ?? after,
    };
  }

  /** Fase 3: cada llegada (nueva o duplicada) se avisa a ONE, que crea o une el ciclo. Reintentos no duplican. */
  private async enqueueArrival(tx: Prisma.TransactionClient, area: string, eventKey: string, conversationId: number | null): Promise<void> {
    if (!this.oneEvents) return;
    const entry = await tx.education_lead_entries.findUniqueOrThrow({
      where: { area_event_key: { area, event_key: eventKey } },
      include: {
        contact: { select: { name: true, last_name: true, phone: true, email: true, dni: true, whatsapp_user_id: true } },
        origin: { select: { payload: true, conversation_id: true } },
        program: { select: { slug: true } },
        cycle: {
          select: {
            program: { select: { slug: true } },
            lead_status: { select: { slug: true } },
            assigned_user: { select: { email: true } },
            last_interaction_at: true, closed_at: true, close_reason: true,
          },
        },
      },
    });
    const chatId = conversationId ?? entry.origin?.conversation_id ?? null;
    const [conversation, firstMessage] = chatId
      ? await Promise.all([
          tx.conversations.findUnique({
            where: { id: chatId }, select: { wa_username: true, whatsapp_line: { select: { phone_number_id: true } } },
          }),
          tx.chat_messages.findFirst({
            where: { conversation_id: chatId, direction: 'inbound' },
            orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
            select: { body_text: true, raw_payload: true },
          }),
        ])
      : [null, null];
    await this.oneEvents.enqueue(educationArrivalEvent({
      entry,
      category: entry.cycle?.program?.slug ?? entry.program?.slug ?? educationProgramOf(area) ?? 'general',
      conversationId: chatId,
      waUsername: conversation?.wa_username ?? null,
      waPhoneNumberId: conversation?.whatsapp_line?.phone_number_id ?? null,
      firstMessageText: firstMessage?.body_text ?? null,
      senderPhone: extractInboundSenderIdentity((firstMessage?.raw_payload ?? {}) as Record<string, unknown>, undefined)?.phone,
    }), tx);
  }

  /** Aditivo: si ONE ya tiene oportunidad abierta para el contacto, vincula el ciclo WA. */
  private async linkOneOpportunity(
    area: string,
    eventKey: string,
  ): Promise<void> {
    if (!this.oneOpportunityLink) return;
    const entry = await this.prisma.education_lead_entries.findUnique({
      where: { area_event_key: { area, event_key: eventKey } },
      select: {
        cycle_id: true,
        contact_id: true,
        contact: { select: { phone: true, email: true, whatsapp_user_id: true, dni: true } },
        cycle: { select: { program: { select: { slug: true } } } },
      },
    });
    if (!entry?.cycle_id) return;
    await this.oneOpportunityLink.tryLinkCycle({
      category: entry.cycle?.program?.slug ?? educationProgramOf(area) ?? 'general',
      waCycleId: entry.cycle_id,
      waContactId: entry.contact_id,
      phone: entry.contact.phone,
      email: entry.contact.email,
      whatsappUserId: entry.contact.whatsapp_user_id,
      dni: entry.contact.dni,
      markInbound: true,
    });
  }

  async listEntries(params: {
    area?: string; channel?: string; q?: string; view?: string;
    unassigned?: boolean; page?: number; limit?: number;
  }) {
    const scope = this.leadScope(params.area);
    const areas = scope.areas;
    const view = params.view || 'recent';
    if (!['recent', 'new_number', 'duplicate', 'reassignable', 'conflict', 'in_progress', 'all', 'solo_contacto'].includes(view)) {
      throw new BadRequestException('Vista de leads inválida');
    }
    const cutoff = new Date(Date.now() - SIXTY_DAYS_MS);
    const q = String(params.q ?? '').trim();
    const and: Prisma.education_lead_entriesWhereInput[] = [];
    if (scope.onlyGeneral) and.push({ program_id: null });
    else if (scope.program) and.push(this.programOrLegacyFilter(scope.program));
    if (q) {
      const match: Prisma.education_lead_entriesWhereInput = { OR: [
        { contact: { is: contactSearchWhere(q) } },
        { contact: { is: { conversations: { some: { wa_username: { contains: q.replace(/^@/, ''), mode: 'insensitive' } } } } } },
        { origin: { is: { whatsapp_user_id: { contains: q, mode: 'insensitive' } } } },
        { source_label: { contains: q, mode: 'insensitive' } },
      ] };
      const ids = await searchIds((take) => this.prisma.education_lead_entries.findMany({
        where: { area: { in: areas }, AND: [...and, match] }, select: { id: true }, take,
      }));
      and.push(ids ? { id: { in: ids } } : match);
    }
    const base: Prisma.education_lead_entriesWhereInput = {
      area: { in: areas },
      ...(view === 'conflict' ? {} : { occurred_at: { gte: cutoff } }),
      classification: { not: 'dismissed' },
      ...(params.channel ? { channel: params.channel } : {}),
      ...(and.length ? { AND: and } : {}),
    };
    const where: Prisma.education_lead_entriesWhereInput = {
      ...base,
      ...(view === 'duplicate' ? { classification: 'duplicate' } : {}),
      ...(view === 'new_number' ? { assignment_rule: 'new_number' } : {}),
      ...(view === 'reassignable' ? { assignment_rule: 'reassignable' } : {}),
      ...(view === 'conflict' ? { classification: 'conflict', reviewed_at: null } : {}),
      ...(view === 'in_progress' ? { cycle: { is: { assigned_user_id: { not: null } } } } : {}),
      ...(params.unassigned ? { cycle: { is: { assigned_user_id: null } } } : {}),
      ...(view === 'all' ? { occurred_at: undefined, classification: undefined } : {}),
    };
    const page = params.page ?? 1;
    const limit = params.limit ?? 50;
    const [total, items, recent, newNumbers, duplicates, reassignable, conflicts, inProgress, unassigned, eligibleEntries] = await this.prisma.$transaction([
      this.prisma.education_lead_entries.count({ where }),
      this.prisma.education_lead_entries.findMany({
        where, orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit, take: limit,
        include: {
          program: { select: { slug: true } },
          contact: { select: { id: true, person_id: true, name: true, last_name: true, phone: true,
            whatsapp_user_id: true, email: true,
            conversations: { where: { wa_username: { not: null } },
              orderBy: { updated_at: 'desc' }, take: 1, select: { wa_username: true } },
            education_lead_cycles: { orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
              take: 1, select: { id: true } },
          } },
          origin: { select: { whatsapp_user_id: true,
            conversations: { select: { wa_username: true } } } },
          cycle: { include: {
            assigned_user: { select: { id: true, first_name: true, last_name: true, email: true } },
            lead_status: { select: { id: true, label: true } },
          } },
        },
      }),
      this.prisma.education_lead_entries.count({ where: base }),
      this.prisma.education_lead_entries.count({ where: { ...base, assignment_rule: 'new_number' } }),
      this.prisma.education_lead_entries.count({ where: { ...base, classification: 'duplicate' } }),
      this.prisma.education_lead_entries.count({ where: { ...base, assignment_rule: 'reassignable' } }),
      this.prisma.education_lead_entries.count({
        where: {
          ...base,
          occurred_at: undefined,
          classification: 'conflict',
          reviewed_at: null,
        },
      }),
      this.prisma.education_lead_entries.count({ where: { ...base, cycle: { is: { assigned_user_id: { not: null } } } } }),
      this.prisma.education_lead_entries.count({ where: { ...base, cycle: { is: { assigned_user_id: null } } } }),
      this.prisma.education_lead_entries.findMany({ where: {
        ...base, assignment_rule: 'new_number', cycle: { is: { assigned_user_id: null } },
      }, select: { contact_id: true, cycle_id: true } }),
    ]);
    const latestCycles = eligibleEntries.length ? await this.prisma.education_lead_cycles.findMany({
      where: { contact_id: { in: [...new Set(eligibleEntries.map((entry) => entry.contact_id))] } },
      orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
      select: { id: true, contact_id: true },
    }) : [];
    const latestByContact = new Map<number, number>();
    for (const cycle of latestCycles) {
      if (!latestByContact.has(cycle.contact_id)) latestByContact.set(cycle.contact_id, cycle.id);
    }
    const eligible = eligibleEntries.filter((entry) =>
      entry.cycle_id !== null && latestByContact.get(entry.contact_id) === entry.cycle_id).length;
    return {
      items: items.map((item) => ({
        id: item.id, area: item.area, contact_id: item.contact_id,
        person_id: item.contact.person_id,
        categoria: item.program?.slug ?? educationProgramOf(item.area),
        channel: item.channel,
        source_key: item.source_key,
        source_label: item.source_label,
        phone: item.contact.phone, email: item.contact.email,
        whatsapp_user_id: item.contact.whatsapp_user_id ?? item.origin?.whatsapp_user_id ?? null,
        wa_username: item.origin?.conversations?.wa_username
          ?? item.contact.conversations[0]?.wa_username ?? null,
        first_seen_at: item.occurred_at, last_seen_at: item.cycle?.last_interaction_at ?? item.occurred_at,
        classification: item.classification, assignment_rule: item.assignment_rule,
        conflict_reason: item.conflict_reason,
        previous_assigned_user_id: item.previous_assigned_user_id,
        previous_advisor_label: item.previous_advisor_label,
        previous_status_label: item.previous_status_label,
        previous_interaction_at: item.previous_interaction_at,
        reviewed_at: item.reviewed_at, cycle_id: item.cycle_id,
        assigned_user_id: item.cycle?.assigned_user_id ?? null,
        requires_review: item.cycle?.requires_review ?? false,
        is_current_cycle: item.cycle_id !== null &&
          item.cycle_id === item.contact.education_lead_cycles[0]?.id,
        assigned_user_label: item.cycle?.assigned_user ? formatAdvisorLabel(item.cycle.assigned_user) : null,
        lead_status_id: item.cycle?.lead_status_id ?? null,
        contacts: { id: item.contact.id, name: item.contact.name,
          last_name: item.contact.last_name, phone: item.contact.phone,
          whatsapp_user_id: item.contact.whatsapp_user_id,
          wa_username: item.contact.conversations[0]?.wa_username ?? null,
          email: item.contact.email, lead_status: item.cycle?.lead_status ?? null },
      })),
      counts: { recent, new_number: newNumbers, duplicate: duplicates,
        reassignable, conflict: conflicts,
        in_progress: inProgress, unassigned, eligible },
      total, page, limit, pages: Math.ceil(total / limit),
    };
  }

  async catalogs(readOnly = false) {
    if (!readOnly) for (const area of EDUCATION_AREAS) {
      await syncEducationLeadStatuses(this.prisma, area);
    }
    const [users, statuses] = await Promise.all([
      this.prisma.users.findMany({
        where: { is_provisioned: true,
          OR: [{ area: { in: EDUCATION_AREAS } }, { is_master: true },
            { user_areas: { some: { area: { in: EDUCATION_AREAS } } } },
            userWorksArea('educacion')],
        },
        select: { id: true, email: true, first_name: true, last_name: true, area: true, is_master: true, role_slug: true,
          user_areas: { select: { area: true } },
          memberships: { where: { active: true }, include: {
            business_area: { select: { slug: true } },
            programs: { include: { program: { select: { slug: true, active: true } } } },
            lines: { select: { line: { select: { phone_number_id: true } } } },
          } } },
        orderBy: { id: 'asc' },
      }),
      this.prisma.lead_status_definitions.findMany({
        where: { area: { in: EDUCATION_AREAS }, active: true },
        orderBy: [{ area: 'asc' }, { sort_order: 'asc' }],
        select: { id: true, area: true, label: true, slug: true, is_default: true },
      }),
    ]);
    const allLines = await this.prisma.whatsapp_lines.findMany({ select: { id: true, phone_number_id: true, display_phone_number: true } });
    const lines = new Map(allLines.map((line) => [line.id, line.phone_number_id]));
    const scopes = await Promise.all(users.map((user) => user.is_master || !this.userAreas
      || !user.memberships.some((m) => m.business_area.slug === 'educacion')
      ? null
      : this.userAreas.resolveBusinessAccess(user.id, 'educacion').then((a) => a.scope, () => null)));
    return { advisors: users.map((user, index) => ({
      // ONE empareja por correo (historial de etapas, asesor de Anura).
      id: user.id, label: formatAdvisorLabel(user), email: user.email.toLowerCase(),
      // ONE reparte con esto («Asignar automáticamente», fase 5), con la misma regla que userWorksArea al aceptar el asesor.
      role: user.role_slug,
      all_programs: user.memberships.some((m) => m.business_area.slug === 'educacion' && m.access_mode === 'all'),
      programs: [...new Set(user.memberships.filter((m) => m.business_area.slug === 'educacion')
        .flatMap((m) => m.programs.filter((grant) => grant.program.active).map((grant) => grant.program.slug)))],
      areas: user.is_master ? EDUCATION_AREAS : educationAreasOf(user),
      // Líneas (phone_number_id) donde puede abrir chats, con las del equipo que dejó; null: todas.
      lines: scopes[index]?.lineMode === 'restricted'
        ? chatLineIds(scopes[index]!).flatMap((id) => lines.get(id) ?? []) : null,
      // Incluidas a mano: la atiende aunque no sea asesor comercial ni tenga programas (La Molina → ezurita).
      included_lines: user.memberships.filter((m) => m.business_area.slug === 'educacion')
        .flatMap((m) => m.lines.map((grant) => grant.line.phone_number_id)),
      exit_categories: scopes[index]?.exitCategorySlugs ?? [],
      // Categorías (general, ca, ep, sedes) que abre; null: todas. ONE no asigna lo que no puede abrir aquí.
      categories: scopes[index]?.categorySlugs ?? null,
    })), statuses,
    // ONE no acepta estos números como teléfono de un cliente.
    line_phones: allLines.flatMap((line) => line.display_phone_number ?? []) };
  }

  async updateManagement(contactId: number, area: string, changes: {
    assigned_user_id?: number | null; lead_status_id?: number | null; actor_email?: string;
    lead_id?: number;
    promise_at?: string | null;
    lost_reason?: string | null;
  }) {
    this.areas(area);
    const contact = await this.prisma.contacts.findFirst({
      where: { id: contactId, area: { in: EDUCATION_AREAS } },
    });
    if (!contact) throw new NotFoundException('Contacto no encontrado');
    if (changes.assigned_user_id !== undefined) {
      throw new BadRequestException('El asesor de Educación se asigna desde la cola de MALI ONE');
    }

    let managementArea = area;
    let preloadedCycle: {
      id: number;
      contact_id: number;
      area: string;
      closed_at: Date | null;
      assigned_user_id: number | null;
      first_assigned_at: Date | null;
      lead_status_id: number | null;
      program?: { slug: string } | null;
    } | null = null;
    if (changes.lead_id) {
      preloadedCycle = await this.prisma.education_lead_cycles.findFirst({
        where: {
          id: changes.lead_id,
          contact_id: contactId,
          area: { in: EDUCATION_AREAS },
        },
        include: { program: { select: { slug: true } } },
      });
      if (!preloadedCycle) throw new NotFoundException('Oportunidad no encontrada');
      managementArea = educationManagementArea({
        area: preloadedCycle.area,
        programSlug: preloadedCycle.program?.slug,
      });
    }

    let nextStatus: { id: number; is_terminal: boolean; slug: string } | null = null;
    if (changes.lead_status_id !== undefined && changes.lead_status_id !== null) {
      nextStatus = await this.prisma.lead_status_definitions.findFirst({
        where: { id: changes.lead_status_id, area: managementArea, active: true },
        select: { id: true, is_terminal: true, slug: true },
      });
      if (!nextStatus) throw new BadRequestException('Estado no disponible para este número');
      // Pago reportado exige datos del participante y operación asociada; Venta exitosa la fija Caja.
      if (['pago_reportado', 'venta_exitosa', 'convertido'].includes(nextStatus.slug)) {
        throw new BadRequestException(nextStatus.slug === 'pago_reportado'
          ? 'Usa «Reportar pago»: pide los datos del participante y la operación'
          : 'Venta exitosa la confirma Caja después de Pago reportado');
      }
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20260924::integer, ${contactId}::integer)`;
      let cycle = preloadedCycle
        ? await tx.education_lead_cycles.findFirst({
            where: { id: preloadedCycle.id, contact_id: contactId },
          })
        : await tx.education_lead_cycles.findFirst({
            where: { contact_id: contactId, area, closed_at: null },
            orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
          });
      if (!cycle && !changes.lead_id) {
        cycle = await tx.education_lead_cycles.findFirst({
          where: { contact_id: contactId, area },
          orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
        });
      }
      if (!cycle && changes.lead_id) {
        throw new NotFoundException('Oportunidad no encontrada');
      }
      if (!cycle) {
        const defaultStatus = await tx.lead_status_definitions.findFirst({
          where: { area: managementArea, is_default: true, active: true },
          select: { id: true },
        });
        cycle = await tx.education_lead_cycles.create({ data: {
          contact_id: contactId,
          person_id: contact.person_id,
          area: managementArea,
          started_at: contact.created_at,
          last_interaction_at: contact.created_at,
          inactivity_deadline_at: inactivityDeadlineFrom(contact.created_at),
          lead_status_id: nextStatus?.id ?? defaultStatus?.id ?? null,
          lead_score: null,
        } });
        await projectLeadAssignee(tx, cycle.id, null, new Date());
        await tx.education_lead_alerts.create({
          data: {
            cycle_id: cycle.id,
            business_area_id: contact.business_area_id,
            area: managementArea,
            event_type: 'new_lead',
          },
        }).catch(() => undefined);
      }
      if (cycle.closed_at && changes.lead_status_id === undefined) {
        return cycle;
      }
      if (cycle.closed_at && changes.lead_status_id !== undefined) {
        throw new BadRequestException('El lead está cerrado; inicia una nueva atención');
      }
      const previousAssigneeId = cycle.assigned_user_id;
      const previousStatusId = cycle.lead_status_id;
      const now = new Date();
      if (isSaleStatusSlug(nextStatus?.slug)) {
        throw new BadRequestException('Venta exitosa se registra al asociar el pago o al cerrar sin pago');
      }
      if (isPaymentReportedStatusSlug(nextStatus?.slug)) {
        throw new BadRequestException('Asocia el código de pago para pasar a Pago reportado');
      }
      const closing = nextStatus
        ? statusClosesEducationCycle(nextStatus.slug) || Boolean(nextStatus.is_terminal)
        : false;
      let promiseAt: Date | null | undefined;
      if (changes.promise_at !== undefined) {
        if (changes.promise_at === null || changes.promise_at === '') {
          promiseAt = null;
        } else {
          const parsed = new Date(changes.promise_at);
          if (Number.isNaN(parsed.getTime())) {
            throw new BadRequestException('promise_at inválida');
          }
          promiseAt = parsed;
        }
      }
      const isPromesaPago = nextStatus?.slug === 'promesa_de_compra';
      if (isPromesaPago && promiseAt === undefined && !cycle.promise_at) {
        throw new BadRequestException('Promesa requiere fecha (promise_at)');
      }
      if (isPromesaPago && promiseAt === null) {
        throw new BadRequestException('Promesa requiere fecha (promise_at)');
      }
      const lostReason = changes.lost_reason === undefined
        ? undefined
        : (String(changes.lost_reason ?? '').trim() || null);
      const isLostLike = nextStatus?.slug === 'perdido'
        || nextStatus?.slug === 'no_interesado'
        || nextStatus?.slug === 'sin_respuesta'
        || nextStatus?.slug === 'inactividad';
      if (nextStatus?.slug === 'perdido' && !lostReason && !cycle.lost_reason) {
        throw new BadRequestException('Perdido requiere motivo (lost_reason)');
      }
      cycle = await tx.education_lead_cycles.update({
        where: { id: cycle.id },
        data: {
          ...(changes.lead_status_id !== undefined ? { lead_status_id: changes.lead_status_id } : {}),
          ...(promiseAt !== undefined ? { promise_at: promiseAt } : {}),
          ...(lostReason !== undefined ? { lost_reason: lostReason } : {}),
          ...(closing ? {
            closed_at: now,
            close_reason:
              isLostLike
                ? 'lost'
                : 'terminal_status',
          } : {}),
          updated_at: now,
        },
      });
      if (closing) await endLeadConversationLinks(tx, cycle.id, now);
      if (changes.lead_status_id !== undefined) {
        await tx.audit_logs.create({ data: {
          event_type: 'education.lead.management',
          message: `Gestión del lead de contacto ${contactId}`,
          actor_email: changes.actor_email ?? 'mali-one@system', area: managementArea,
          meta: {
            contact_id: contactId, cycle_id: cycle.id, management_area: managementArea,
            from_assigned_user_id: previousAssigneeId,
            to_assigned_user_id: previousAssigneeId,
            from_lead_status_id: previousStatusId,
            to_lead_status_id: changes.lead_status_id === undefined
              ? previousStatusId : changes.lead_status_id,
            closed_at: cycle.closed_at,
          },
        } });
      }
      return cycle;
    });
  }

  async reviewEntry(id: number, area: string, action: 'open_new' | 'keep_existing' | 'dismiss',
    actorEmail?: string) {
    this.areas(area);
    return this.prisma.$transaction(async (tx) => {
      const entry = await tx.education_lead_entries.findFirst({ where: { id, area } });
      if (!entry) throw new NotFoundException('Entrada no encontrada');
      if (entry.classification !== 'conflict') throw new BadRequestException('La entrada no tiene conflicto');
      if (entry.reviewed_at) throw new BadRequestException('El conflicto ya fue revisado');
      const contact = await tx.contacts.findUnique({
        where: { id: entry.contact_id },
        select: { person_id: true, business_area_id: true },
      });
      if (!contact) throw new NotFoundException('Contacto no encontrado');
      const programKey = entry.program_id ?? 0;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${contact.person_id}::integer, ${programKey}::integer)`;
      const latestCycle = await tx.education_lead_cycles.findFirst({
        where: {
          ...exactCategoryCycleWhere({
            personId: contact.person_id,
            area,
            programId: entry.program_id,
          }),
        },
        orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
      });
      if (action !== 'dismiss' && latestCycle && latestCycle.started_at > entry.occurred_at) {
        throw new BadRequestException('Hay un ciclo posterior; revisa esta entrada con el historial actualizado');
      }
      let cycleId = entry.cycle_id;
      if (action === 'open_new') {
        const status = await tx.lead_status_definitions.findFirst({
          where: { area, active: true, is_default: true }, select: { id: true },
        });
        if (latestCycle && !latestCycle.closed_at) {
          await tx.education_lead_cycles.update({
            where: { id: latestCycle.id },
            data: {
              closed_at: entry.occurred_at,
              close_reason: 'superseded_review',
              updated_at: new Date(),
            },
          });
          await endLeadConversationLinks(tx, latestCycle.id, entry.occurred_at);
        }
        const cycle = await tx.education_lead_cycles.create({ data: {
          area, contact_id: entry.contact_id, person_id: contact.person_id,
          business_area_id: contact.business_area_id,
          program_id: entry.program_id ?? null,
          started_at: entry.occurred_at,
          last_interaction_at: entry.occurred_at,
          first_inbound_at: isCommercialLeadChannel(entry.channel) ? null : entry.occurred_at,
          inactivity_deadline_at: inactivityDeadlineFrom(entry.occurred_at),
          lead_status_id: status?.id ?? null,
          // El asesor lo pone MALI ONE.
          assigned_user_id: null,
          requires_review: true,
        } });
        cycleId = cycle.id;
        await projectLeadAssignee(tx, cycle.id, null, new Date());
        await tx.education_lead_alerts.create({
          data: {
            cycle_id: cycle.id,
            business_area_id: contact.business_area_id,
            area,
            event_type: 'new_lead',
          },
        }).catch(() => undefined);
      } else if (action === 'keep_existing' && cycleId) {
        await tx.education_lead_cycles.update({ where: { id: cycleId }, data: {
          last_interaction_at: latestCycle && latestCycle.last_interaction_at > entry.occurred_at
            ? latestCycle.last_interaction_at : entry.occurred_at,
          updated_at: new Date(),
        } });
      }
      const reviewed = await tx.education_lead_entries.update({ where: { id }, data: {
        cycle_id: action === 'dismiss' ? null : cycleId,
        classification: action === 'open_new' ? 'new' : action === 'keep_existing' ? 'duplicate' : 'dismissed',
        assignment_rule: action === 'open_new' ? 'reassignable'
          : action === 'keep_existing' ? 'same_advisor' : 'conflict',
        reviewed_at: new Date(), conflict_reason: null,
      } });
      await tx.audit_logs.create({ data: {
        event_type: 'education.lead.conflict_reviewed',
        message: `Conflicto de lead ${id} resuelto: ${action}`,
        actor_email: actorEmail ?? 'mali-one@system', area,
        meta: { entry_id: id, contact_id: entry.contact_id, action, cycle_id: cycleId },
      } });
      return reviewed;
    });
  }

  async markFirstHumanReply(leadId: number, at = new Date()): Promise<void> {
    await this.prisma.education_lead_cycles.updateMany({
      where: { id: leadId, first_human_reply_at: null, closed_at: null },
      data: { first_human_reply_at: at, updated_at: at },
    });
  }

  async linkConversation(cycleId: number, conversationId: number): Promise<void> {
    if (!cycleId || !conversationId) return;
    await this.prisma.$transaction((tx) => this.linkConversationInTransaction(tx, cycleId, conversationId));
  }

  private async linkConversationInTransaction(tx: Prisma.TransactionClient, cycleId: number, conversationId: number): Promise<void> {
    // Serialize against closure: no new live link may appear after closed_at is set.
    const rows = await tx.$queryRaw<Array<{ closed_at: Date | null; assigned_user_id: number | null }>>`
      SELECT closed_at, assigned_user_id FROM education_lead_cycles WHERE id = ${cycleId} FOR UPDATE`;
    if (!rows.length || rows[0].closed_at) throw new BadRequestException('El lead está cerrado o no existe');
    const inserted = await tx.$executeRaw`
      INSERT INTO education_lead_conversation_links (cycle_id, conversation_id)
      SELECT lead.id, c.id FROM education_lead_cycles lead
      JOIN conversations c ON c.id = ${conversationId} AND c.business_area_id = lead.business_area_id
      JOIN contacts ct ON ct.id = c.contact_id AND ct.person_id = lead.person_id
      LEFT JOIN whatsapp_lines line ON line.id = c.whatsapp_line_id
      WHERE lead.id = ${cycleId} AND line.program_id IS NOT DISTINCT FROM lead.program_id
      ON CONFLICT (cycle_id, conversation_id) WHERE unlinked_at IS NULL DO NOTHING`;
    if (!inserted) {
      const existing = await tx.education_lead_conversation_links.findFirst({
        where: { cycle_id: cycleId, conversation_id: conversationId, unlinked_at: null },
        select: { id: true },
      });
      if (!existing) throw new BadRequestException('La conversación no pertenece al contexto del lead');
    }
    // Un chat libre del lead es de su asesor; si no, él no puede abrirlo. Los de otra persona no se tocan.
    if (rows[0].assigned_user_id) await projectLeadAssignee(tx, cycleId, rows[0].assigned_user_id, new Date(), true);
  }

  async findOpenLeadForConversation(conversationId: number, area: string) {
    if (!isEducationAttentionArea(area)) return null;
    const conversation = await this.prisma.conversations.findFirst({
      where: { id: conversationId, area },
      select: {
        id: true,
        contact_id: true,
        whatsapp_line: { select: { program_id: true } },
        contacts: { select: { person_id: true } },
      },
    });
    if (!conversation?.contact_id || !conversation.contacts) return null;
    const programId = conversation.whatsapp_line?.program_id ?? null;
    const cycleWhere = {
      ...exactOpenCycleWhere({
        personId: conversation.contacts.person_id,
        area,
        programId,
      }),
      ...cycleSegmentAccessWhere(),
    };
    const linked = await this.prisma.education_lead_conversation_links.findFirst({
      where: {
        conversation_id: conversationId,
        unlinked_at: null,
        cycle: cycleWhere,
      },
      orderBy: [{ linked_at: 'desc' }, { id: 'desc' }],
      include: { cycle: true },
    });
    if (linked?.cycle) return linked.cycle;
    return this.prisma.education_lead_cycles.findFirst({
      where: cycleWhere,
      orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
    });
  }

  async getAttentionForContext(input: {
    contactId: number;
    area: string;
    conversationId?: number | null;
    programId?: number | null;
    user?: AuthUser;
  }) {
    this.areas(input.area);
    const contact = await this.prisma.contacts.findFirst({
      where: { id: input.contactId, area: input.area, ...segmentAccessContactWhere() },
      select: { id: true, person_id: true },
    });
    if (!contact) throw new NotFoundException('Contacto no encontrado');
    let programId = input.programId ?? null;
    let lineId: number | null | undefined;
    if (input.conversationId) {
      const conversation = await this.prisma.conversations.findFirst({
        where: { id: input.conversationId, area: input.area, ...conversationAccessWhere() },
        select: {
          contact_id: true,
          whatsapp_line_id: true,
          whatsapp_line: { select: { program_id: true } },
        },
      });
      if (!conversation || conversation.contact_id !== contact.id) {
        throw new BadRequestException('La conversación no pertenece a este contacto');
      }
      programId = conversation.whatsapp_line?.program_id ?? null;
      lineId = conversation.whatsapp_line_id ?? null;
    }
    const cycleInclude = {
      program: { select: { slug: true } },
      lead_status: { select: { id: true, label: true, slug: true } },
      assigned_user: {
        select: { id: true, first_name: true, last_name: true, email: true },
      },
    } as const;
    const cycleScope = cycleSegmentAccessWhere();
    const openCycle = await this.prisma.education_lead_cycles.findFirst({
      where: {
        ...exactOpenCycleWhere({ personId: contact.person_id, area: input.area, programId }),
        ...cycleScope,
      },
      orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
      include: cycleInclude,
    });
    // Históricos: venta cerrada (regla vieja) también debe poder asociar pago.
    const cycle =
      openCycle ??
      (await this.prisma.education_lead_cycles.findFirst({
        where: {
          ...exactCategoryCycleWhere({ personId: contact.person_id, area: input.area, programId }),
          ...cycleScope,
        },
        orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
        include: cycleInclude,
      }));
    if (!cycle) return null;
    if (input.user) {
      this.assertCanAccessLeadContext(input.user, cycle, lineId);
    }
    return {
      id: cycle.id,
      contact_id: cycle.contact_id,
      person_id: cycle.person_id,
      program_id: cycle.program_id,
      area: cycle.area,
      closed_at: cycle.closed_at,
      assigned_user_id: cycle.assigned_user_id,
      assigned_user_label: cycle.assigned_user ? formatAdvisorLabel(cycle.assigned_user) : null,
      lead_status: cycle.lead_status,
      requires_review: cycle.requires_review,
    };
  }

  /** Explicit CTA after close / ambiguous inbound: open a fresh opportunity. */
  async startAttention(input: {
    contactId: number;
    area: string;
    programId?: number | null;
    actorEmail?: string;
    conversationId?: number | null;
    user?: AuthUser;
  }) {
    this.areas(input.area);
    if (!(await this.isAttentionV1Enabled())) {
      throw new BadRequestException('Atención v1 no está activada en este entorno');
    }
    return this.prisma.$transaction(async (tx) => {
      const contact = await tx.contacts.findFirst({
        where: { id: input.contactId, area: input.area, ...segmentAccessContactWhere() },
        select: { id: true, person_id: true, business_area_id: true, created_at: true },
      });
      if (!contact) throw new NotFoundException('Contacto no encontrado');
      let programId = input.programId ?? null;
      let lineId: number | null | undefined;
      if (input.conversationId) {
        const conversation = await tx.conversations.findFirst({
          where: { id: input.conversationId, area: input.area, ...conversationAccessWhere() },
          select: {
            contact_id: true,
            whatsapp_line_id: true,
            whatsapp_line: { select: { program_id: true } },
          },
        });
        if (!conversation || conversation.contact_id !== contact.id) {
          throw new BadRequestException('La conversación no pertenece a este contacto');
        }
        programId = conversation.whatsapp_line?.program_id ?? null;
        lineId = conversation.whatsapp_line_id ?? null;
      }
      let programSlug: string | null = null;
      if (programId != null) {
        const program = await tx.business_programs.findUnique({
          where: { id: programId },
          select: { slug: true },
        });
        programSlug = program?.slug ?? null;
      }
      if (input.user) {
        this.assertCanAccessLeadContext(
          input.user,
          {
            area: input.area,
            program_id: programId,
            program: { slug: programSlug },
          },
          lineId,
        );
      }
      const programKey = programId ?? 0;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${contact.person_id}::integer, ${programKey}::integer)`;
      const open = await tx.education_lead_cycles.findFirst({
        where: exactOpenCycleWhere({
          personId: contact.person_id,
          area: input.area,
          programId,
        }),
        orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
      });
      if (open) {
        const segmentScope = cycleSegmentAccessWhere();
        if (
          segmentScope.contact &&
          !(await tx.education_lead_cycles.findFirst({
            where: { id: open.id, ...segmentScope },
            select: { id: true },
          }))
        ) {
          throw new NotFoundException('Lead no encontrado');
        }
        if (input.conversationId) {
          const existing = await tx.education_lead_conversation_links.findFirst({
            where: {
              cycle_id: open.id,
              conversation_id: input.conversationId,
              unlinked_at: null,
            },
          });
          if (!existing) {
            await tx.education_lead_conversation_links.create({
              data: { cycle_id: open.id, conversation_id: input.conversationId },
            });
          }
        }
        return open;
      }
      const status = await tx.lead_status_definitions.findFirst({
        where: { area: input.area, is_default: true, active: true },
        select: { id: true },
      });
      const now = new Date();
      const cycle = await tx.education_lead_cycles.create({
        data: {
          area: input.area,
          contact_id: contact.id,
          person_id: contact.person_id,
          program_id: programId,
          started_at: now,
          last_interaction_at: now,
          // Explicit CTA without inbound evidence: leave first_inbound_at null.
          first_inbound_at: null,
          inactivity_deadline_at: inactivityDeadlineFrom(now),
          lead_status_id: status?.id ?? null,
          requires_review: false,
        },
      });
      await projectLeadAssignee(tx, cycle.id, null, now);
      await tx.education_lead_alerts.create({
        data: {
          cycle_id: cycle.id,
          business_area_id: contact.business_area_id,
          program_id: programId,
          area: input.area,
          event_type: 'new_lead',
        },
      });
      if (input.conversationId) {
        await tx.education_lead_conversation_links.create({
          data: { cycle_id: cycle.id, conversation_id: input.conversationId },
        });
      }
      // Si un asesor ya respondió antes de «Iniciar ciclo», ONE debe saberlo: el lead es de quien lo contacta primero.
      // Mismo aviso (y mismo event_id) que el trigger education_cycle_message_touch, que solo mira ciclos ya abiertos.
      await tx.$executeRaw`
        INSERT INTO commercial_channel_outbox (event_id, event_type, payload, occurred_at)
        SELECT 'wa-touch-' || ${cycle.id}::integer || '-' || to_char(m.created_at AT TIME ZONE 'America/Lima', 'YYYYMMDD') || '-w-' || u.id,
          'wa.message.outbound',
          jsonb_build_object('waCycleId', ${cycle.id}::integer, 'conversationId', m.conversation_id,
            'messageId', m.wa_message_id, 'massive', false, 'actorEmail', lower(u.email)),
          m.created_at
        FROM chat_messages m
        JOIN conversations v ON v.id = m.conversation_id
        JOIN contacts ct ON ct.id = v.contact_id
        LEFT JOIN whatsapp_lines line ON line.id = v.whatsapp_line_id
        JOIN users u ON u.id = CASE WHEN m.raw_payload->'_mali_sender'->>'user_id' ~ '^[0-9]{1,9}$'
          THEN (m.raw_payload->'_mali_sender'->>'user_id')::integer END
        WHERE ct.person_id = ${contact.person_id}::integer AND v.business_area_id = ${contact.business_area_id}::integer
          AND line.program_id IS NOT DISTINCT FROM ${programId}::integer
          AND m.direction = 'outbound' AND NOT m.is_ai
          AND m.message_type NOT IN ('system', 'reaction', 'unsupported', 'campaign')
          AND m.created_at > now() - interval '24 hours'
          AND m.created_at > COALESCE((SELECT max(old.closed_at) FROM education_lead_cycles old
            WHERE old.person_id = ${contact.person_id}::integer
              AND old.program_id IS NOT DISTINCT FROM ${programId}::integer), '-infinity')
        ORDER BY m.created_at
        LIMIT 1
        ON CONFLICT (event_id) DO NOTHING`;
      await tx.audit_logs.create({
        data: {
          event_type: 'education.lead.attention_started',
          message: `Nueva atención iniciada para contacto ${contact.id}`,
          actor_email: input.actorEmail ?? 'system@mali',
          area: input.area,
          meta: { contact_id: contact.id, cycle_id: cycle.id, program_id: programId },
        },
      });
      return cycle;
    });
  }

  /** ONE valida la identidad del participante. WhatsApp solo aporta datos del contacto. */
  async paymentProof(cycleId: number, messageId: number) {
    const message = await this.prisma.chat_messages.findFirst({
      where: { id: messageId, message_type: 'image' }, select: { raw_payload: true, conversation_id: true },
    });
    if (!message || !await this.prisma.education_lead_conversation_links.findFirst({
      where: { cycle_id: cycleId, conversation_id: message.conversation_id, unlinked_at: null },
    })) throw new BadRequestException('La imagen no pertenece a este ciclo');
    const image = await paymentImage(message.raw_payload, message.conversation_id);
    if (!image) throw new BadRequestException('No se pudo guardar la imagen. Máximo 8 MB.');
    return image;
  }

  async paymentContact(cycleId: number) {
    const cycle = await this.prisma.education_lead_cycles.findUnique({
      where: { id: cycleId },
      select: { contact: { select: { name: true, last_name: true, email: true, dni: true } } },
    });
    return cycle?.contact;
  }

  /** Comprobante asociado que Caja aún no confirma: el ciclo abierto pasa a Pago reportado. */
  async markPaymentReported(input: { cycleId: number; actorEmail?: string }) {
    return this.prisma.$transaction(async (tx) => {
      const cycle = await tx.education_lead_cycles.findUnique({
        where: { id: input.cycleId },
        select: { id: true, closed_at: true, area: true, contact_id: true, lead_status_id: true },
      });
      if (!cycle || cycle.closed_at) return null;
      const status = await tx.lead_status_definitions.findUnique({
        where: { area_slug: { area: cycle.area, slug: 'pago_reportado' } },
        select: { id: true },
      });
      if (!status || status.id === cycle.lead_status_id) return null;
      const updated = await tx.education_lead_cycles.update({
        where: { id: cycle.id },
        data: { lead_status_id: status.id, updated_at: new Date() },
      });
      await tx.audit_logs.create({ data: {
        event_type: 'education.lead.management',
        message: `Pago reportado en el ciclo ${cycle.id}`,
        actor_email: input.actorEmail ?? 'system@mali',
        area: cycle.area,
        meta: {
          contact_id: cycle.contact_id, cycle_id: cycle.id, management_area: cycle.area,
          from_lead_status_id: cycle.lead_status_id, to_lead_status_id: status.id,
        },
      } });
      return updated;
    });
  }

  /**
   * Etapa decidida en MALI ONE (árbitro). Igual valor = sin cambio, así no hay eco.
   * Un ciclo cerrado solo acepta otra etapa de cierre (p. ej. venta confirmada por Caja).
   */
  async applyStageFromOne(input: { cycleId: number; stageSlug: string; actorEmail?: string }) {
    const found = await this.prisma.education_lead_cycles.findUnique({
      where: { id: input.cycleId }, select: { contact_id: true },
    });
    if (!found) throw new NotFoundException('Ciclo no encontrado');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20260924::integer, ${found.contact_id}::integer)`;
      const cycle = await tx.education_lead_cycles.findUniqueOrThrow({
        where: { id: input.cycleId },
        select: { id: true, closed_at: true, area: true, contact_id: true, lead_status_id: true },
      });
      const status = await tx.lead_status_definitions.findUnique({
        where: { area_slug: { area: cycle.area, slug: input.stageSlug } },
        select: { id: true, slug: true, is_terminal: true, active: true },
      });
      if (!status?.active) throw new BadRequestException('Etapa no disponible para este ciclo');
      if (status.id === cycle.lead_status_id) return { changed: false, reason: 'sin_cambio' };
      const closing = statusClosesEducationCycle(status.slug) || status.is_terminal;
      if (cycle.closed_at && !closing) return { changed: false, reason: 'ciclo_cerrado' };
      const now = new Date();
      const closesNow = closing && !cycle.closed_at;
      await tx.education_lead_cycles.update({
        where: { id: cycle.id },
        data: {
          lead_status_id: status.id,
          updated_at: now,
          ...(closesNow ? { closed_at: now, close_reason: isSaleStatusSlug(status.slug) ? 'sold' : 'lost' } : {}),
        },
      });
      if (closesNow) await endLeadConversationLinks(tx, cycle.id, now);
      await tx.audit_logs.create({ data: {
        event_type: 'education.lead.management',
        message: `Etapa desde MALI ONE en el ciclo ${cycle.id}`,
        actor_email: input.actorEmail || 'MALI ONE',
        area: cycle.area,
        meta: {
          contact_id: cycle.contact_id, cycle_id: cycle.id, management_area: cycle.area,
          from_lead_status_id: cycle.lead_status_id, to_lead_status_id: status.id, source: 'mali_one',
        },
      } });
      return { changed: true };
    });
  }

  /**
   * Solo completa un ciclo abierto sin programa y sin chat: con chat, el ciclo lleva el programa de su línea
   * (si no, el siguiente mensaje no lo encuentra y abre otro). Nunca mueve CA a EP ni duplica el abierto.
   */
  async applyProgramFromOne(cycleId: number, slug: string) {
    const found = await this.prisma.education_lead_cycles.findUnique({
      where: { id: cycleId }, select: { contact_id: true },
    });
    if (!found) throw new NotFoundException('Ciclo no encontrado');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20260924::integer, ${found.contact_id}::integer)`;
      const cycle = await tx.education_lead_cycles.findUniqueOrThrow({
        where: { id: cycleId }, select: { area: true, contact_id: true, program_id: true, closed_at: true },
      });
      if (cycle.closed_at || cycle.program_id !== null) return { changed: false, reason: 'sin_cambio' };
      const chat = await tx.conversations.findFirst({ where: { contact_id: cycle.contact_id }, select: { id: true } });
      if (chat) return { changed: false, reason: 'tiene_chat' };
      const program = await tx.business_programs.findFirst({
        where: { slug, business_area: { slug: cycle.area } }, select: { id: true },
      });
      if (!program) return { changed: false, reason: 'programa_no_existe' };
      const open = await tx.education_lead_cycles.findFirst({
        where: { contact_id: cycle.contact_id, area: cycle.area, program_id: program.id, closed_at: null }, select: { id: true },
      });
      if (open) return { changed: false, reason: 'ya_hay_ciclo_del_programa' };
      await tx.education_lead_cycles.update({ where: { id: cycleId }, data: { program_id: program.id, updated_at: new Date() } });
      await tx.audit_logs.create({ data: {
        event_type: 'education.lead.management',
        message: `Programa ${slug} desde MALI ONE en el ciclo ${cycleId}`,
        actor_email: 'MALI ONE', area: cycle.area,
        meta: { contact_id: cycle.contact_id, cycle_id: cycleId, program_id: program.id, source: 'mali_one' },
      } });
      return { changed: true };
    });
  }

  /**
   * El cliente es el alumno y ONE confirmó sus datos al reportar el pago: actualiza nombre y apellido;
   * correo y DNI solo llenan vacíos. El celular y los permisos de envío no se tocan. Con `overwrite`, ver `overwriteContactFromOne`.
   */
  async applyContactFromOne(cycleId: number, input: {
    name?: string | null; last_name?: string | null; email?: string | null; dni?: string | null; phone?: string | null; overwrite?: boolean;
  }) {
    if (input.overwrite) return this.overwriteContactFromOne(cycleId, input);
    return this.prisma.$transaction(async (tx) => {
      const cycle = await tx.education_lead_cycles.findUnique({
        where: { id: cycleId },
        select: { area: true, contact: { select: { id: true, area: true, name: true, last_name: true, email: true, dni: true } } },
      });
      if (!cycle) throw new NotFoundException('Ciclo no encontrado');
      const { contact } = cycle;
      const name = input.name?.trim();
      const lastName = input.last_name?.trim();
      const email = input.email?.trim().toLowerCase();
      const dni = input.dni?.trim();
      // Correo y DNI son únicos por área: si ya son de otro contacto no se copian (fallaría y ONE reintentaría sin fin).
      const freeEmail = email && !contact.email?.trim() && !(await tx.contacts.findFirst({
        where: { area: contact.area, email, id: { not: contact.id } }, select: { id: true },
      }));
      const freeDni = dni && !contact.dni?.trim() && !(await tx.contacts.findFirst({
        where: { area: contact.area, dni, id: { not: contact.id } }, select: { id: true },
      }));
      const data = {
        ...(name && name !== contact.name ? { name } : {}),
        ...(lastName && lastName !== contact.last_name ? { last_name: lastName } : {}),
        ...(freeEmail ? { email } : {}),
        ...(freeDni ? { dni } : {}),
      };
      if (!Object.keys(data).length) return { changed: false, reason: 'sin_cambio' };
      await tx.contacts.update({ where: { id: contact.id }, data: { ...data, updated_at: new Date() } });
      if (data.dni) await upsertContactAttributeAuthoritative(tx, contact.id, 'dni', data.dni);
      await tx.audit_logs.create({ data: {
        event_type: 'contact.updated_from_one',
        message: `Datos del cliente confirmados en MALI ONE (ciclo ${cycleId})`,
        actor_email: 'MALI ONE',
        area: cycle.area,
        // Nombre anterior, para poder deshacerlo.
        meta: { contact_id: contact.id, cycle_id: cycleId, fields: Object.keys(data), previous_name: contact.name, previous_last_name: contact.last_name },
      } });
      return { changed: true };
    });
  }

  /**
   * Alguien editó el contacto en ONE: cada campo que viene reemplaza al de aquí (vacío lo borra). `kept` dice cuáles no y por qué:
   * `otro_contacto` ya lo tiene, `linea` es un número del MALI, `chat` el cliente se reconoce por su número actual y, si
   * cambiara, su próximo mensaje abriría otro contacto.
   */
  private async overwriteContactFromOne(cycleId: number, input: {
    name?: string | null; last_name?: string | null; email?: string | null; dni?: string | null; phone?: string | null;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const cycle = await tx.education_lead_cycles.findUnique({
        where: { id: cycleId },
        select: { area: true, contact: { select: {
          id: true, area: true, person_id: true, name: true, last_name: true, email: true, dni: true, phone: true, whatsapp_user_id: true,
        } } },
      });
      if (!cycle) throw new NotFoundException('Ciclo no encontrado');
      const { contact } = cycle;
      // El mismo cliente puede tener ficha en otra área y ahí también se copia: el dato debe estar libre en todas.
      const areas = (await tx.contacts.findMany({ where: { person_id: contact.person_id }, select: { area: true } })).map((row) => row.area);
      const taken = async (where: Prisma.contactsWhereInput) => Boolean(await tx.contacts.findFirst({
        where: { ...where, area: { in: areas }, person_id: { not: contact.person_id } }, select: { id: true },
      }));
      const data: { name?: string; last_name?: string; email?: string | null; dni?: string | null; phone?: string | null } = {};
      const kept: Partial<Record<'phone' | 'email' | 'dni', 'otro_contacto' | 'linea' | 'chat'>> = {};
      const name = input.name?.trim();
      if (name && name !== contact.name) data.name = name;
      const lastName = input.last_name === undefined ? undefined : input.last_name?.trim() ?? '';
      if (lastName !== undefined && lastName !== contact.last_name) data.last_name = lastName;
      const email = input.email === undefined ? undefined : input.email?.trim().toLowerCase() || null;
      if (email !== undefined && email !== (contact.email || null)) {
        if (email && await taken({ email })) kept.email = 'otro_contacto'; else data.email = email;
      }
      const dni = input.dni === undefined ? undefined : input.dni?.trim() || null;
      if (dni !== undefined && dni !== (contact.dni || null)) {
        if (dni && await taken({ dni })) kept.dni = 'otro_contacto'; else data.dni = dni;
      }
      const phone = input.phone === undefined ? undefined : input.phone?.replace(/\D/g, '') || null;
      if (phone !== undefined && phone !== (contact.phone || null)) {
        const chatByPhone = contact.phone && (!contact.whatsapp_user_id
          ? await tx.conversations.findFirst({ where: { OR: [{ contact_id: contact.id }, { area: { in: areas }, phone: contact.phone }] }, select: { id: true } })
          : await tx.conversations.findFirst({ where: { contact_id: contact.id, phone: { not: null } }, select: { id: true } }));
        if (await isMaliLine(tx, phone)) kept.phone = 'linea';
        else if (chatByPhone || (!phone && !contact.whatsapp_user_id)) kept.phone = 'chat';
        else if (phone && (await taken({ phone }) || await tx.conversations.findFirst({
          where: { area: { in: areas }, phone, OR: [{ contact_id: null }, { contact_id: { not: contact.id } }] }, select: { id: true },
        }))) kept.phone = 'otro_contacto';
        else data.phone = phone;
      }
      const fields = Object.keys(data) as Array<keyof typeof data>;
      if (!fields.length) return { changed: false, kept };
      await tx.contacts.update({ where: { id: contact.id }, data: { ...data, updated_at: new Date() } });
      if (data.dni !== undefined) await upsertContactAttributeAuthoritative(tx, contact.id, 'dni', data.dni ?? '');
      await tx.audit_logs.create({ data: {
        event_type: 'contact.updated_from_one',
        message: `Datos del cliente editados en MALI ONE (ciclo ${cycleId})`,
        actor_email: 'MALI ONE',
        area: cycle.area,
        // Valores anteriores, para poder deshacerlo.
        meta: { contact_id: contact.id, cycle_id: cycleId, fields, previous: Object.fromEntries(fields.map((field) => [field, contact[field]])), kept },
      } });
      return { changed: true, kept };
    });
  }

  /**
   * Por qué no puede recibir el ciclo, o null. Manda la línea de su último chat (también las del equipo que dejó,
   * para devolverle un lead tras una cobertura); sin chat, la categoría. Asesor comercial o quien tiene esa línea
   * incluida a mano (un coordinador que atiende una sede). No se mira la línea desde promesa ni en `joined`, otro chat de
   * un cliente que ya es suyo: el asesor abre ese chat (`keptChats`).
   */
  private async advisorCannotTake(
    advisor: { id: number; role_slug: string | null; is_master: boolean },
    cycle: { id: number; area: string; program_id: number | null; program: { slug: string } | null;
      lead_status?: { slug: string } | null },
    relax: boolean,
    joined = false,
  ): Promise<string | null> {
    const [last] = await this.prisma.$queryRaw<Array<{ line_id: number | null }>>`
      SELECT v.whatsapp_line_id AS line_id FROM education_lead_cycles c
      JOIN conversations v ON v.id = ${cycleLastConversationSql()}
      WHERE c.id = ${cycle.id}`;
    const lineId = last?.line_id ?? null;
    const bundle = await this.userAreas!.loadAccessBundle(advisor.id);
    const membership = bundle.memberships.find((m) => m.business_area.slug === 'educacion');
    if (joined && membership) return null;
    const included = lineId !== null && !!membership?.lines.some((grant) => grant.line_id === lineId);
    const roleOk = advisor.role_slug === 'asesor_comercial' || included
      || (relax && (advisor.is_master || ['coordinador', 'master'].includes(advisor.role_slug ?? '')));
    if (!roleOk) return 'asesor_no_existe_en_wa';
    if (!membership) return relax && advisor.is_master ? null : 'asesor_no_existe_en_wa';
    if (KEPT_STAGES.includes(cycle.lead_status?.slug ?? '')) return null;
    const { scope } = await this.userAreas!.businessAccessFromBundle(bundle, cycle.area);
    if (lineId !== null) {
      return scope.lineMode === 'all' || chatLineIds(scope).includes(lineId) ? null : 'asesor_sin_acceso_a_la_linea';
    }
    const category = categorySlugOfCycle(cycle);
    const categories = scope.categorySlugs && [...scope.categorySlugs, ...(scope.exitCategorySlugs ?? [])];
    // Sin chat tampoco se salta la categoría: lo que no puede abrir en WhatsApp no se le asigna.
    return !categories || categories.includes(category) ? null : 'asesor_sin_acceso_al_programa';
  }

  /**
   * Asesor decidido en MALI ONE (se empareja por correo). Igual valor = sin cambio, así no hay eco.
   * Repara los chats del mismo programa incluso cuando el ciclo ya tiene el asesor correcto.
   */
  async applyAssigneeFromOne(input: {
    reviewVersion?: string;
    cycleId: number;
    advisorEmail: string | null;
    actorEmail?: string;
    /** Puente chat WA: no exige grant del programa (hasta el corte). */
    relaxProgramCheck?: boolean;
    /** Otro chat de un cliente que ya atiende: no se le exige la línea. */
    joined?: boolean;
  }) {
    const found = await this.prisma.education_lead_cycles.findUnique({
      where: { id: input.cycleId },
      select: { contact_id: true, area: true, program_id: true, program: { select: { slug: true } }, lead_status: { select: { slug: true } } },
    });
    if (!found) throw new NotFoundException('Ciclo no encontrado');
    const advisor = input.advisorEmail === null ? null : await this.prisma.users.findFirst({
      where: { is_provisioned: true, email: { equals: input.advisorEmail.trim(), mode: 'insensitive' } },
      select: { id: true, role_slug: true, is_master: true },
    });
    if (input.advisorEmail !== null && !advisor) return { changed: false, reason: 'asesor_no_existe_en_wa' };
    const advisorId = advisor?.id ?? null;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20260924::integer, ${found.contact_id}::integer)`;
      const cycle = await tx.education_lead_cycles.findUniqueOrThrow({
        where: { id: input.cycleId },
        select: { id: true, closed_at: true, area: true, contact_id: true, assigned_user_id: true, first_assigned_at: true },
      });
      const now = new Date();
      if (cycle.closed_at) {
        // ONE lo sigue teniendo abierto con este asesor: sin el chat a su nombre no puede abrirlo. Si la persona
        // tiene aquí otro ciclo abierto del programa, sus chats son de ese ciclo y no se tocan. Sin acceso a la
        // línea tampoco: se le quitaría a quien sí lo ve.
        if (advisor && !await this.advisorCannotTake(advisor, { id: cycle.id, ...found }, !!input.relaxProgramCheck)) await tx.$executeRaw`
          UPDATE conversations chat SET assigned_user_id = ${advisorId}, assigned_at = ${now}, updated_at = ${now}
          FROM education_lead_cycles c
          WHERE c.id = ${cycle.id} AND chat.id = ${cycleLastConversationSql()}
            AND chat.assigned_user_id IS DISTINCT FROM ${advisorId}
            AND NOT EXISTS (SELECT 1 FROM education_lead_cycles o WHERE o.person_id = c.person_id
              AND o.program_id IS NOT DISTINCT FROM c.program_id AND o.closed_at IS NULL)`;
        return { changed: false, reason: 'ciclo_cerrado' };
      }
      if (input.reviewVersion) {
        const [live] = await ownerReview(tx, [cycle.id]);
        if (live?.version !== input.reviewVersion || cycle.contact_id !== found.contact_id) {
          return { changed: false, reason: 'revision_desactualizada' };
        }
      }
      if (cycle.assigned_user_id === advisorId) {
        await projectLeadAssignee(tx, cycle.id, advisorId, now);
        return { changed: false, reason: 'sin_cambio' };
      }
      // El permiso va después de «sin cambio»: el mismo asesor no se rechaza aunque ya no tenga el programa.
      const rejected = advisor && await this.advisorCannotTake(advisor, { id: cycle.id, ...found }, !!input.relaxProgramCheck, input.joined);
      if (rejected) return { changed: false, reason: rejected };
      await tx.education_lead_cycles.update({
        where: { id: cycle.id },
        data: {
          assigned_user_id: advisorId, ...(input.reviewVersion ? {} : { requires_review: false }),
          first_assigned_at: cycle.first_assigned_at ?? (advisorId ? now : null), updated_at: now,
        },
      });
      await projectLeadAssignee(tx, cycle.id, advisorId, now);
      await tx.audit_logs.create({ data: {
        event_type: 'education.lead.management',
        message: `Asesor desde MALI ONE en el ciclo ${cycle.id}`,
        actor_email: input.actorEmail || 'MALI ONE',
        area: cycle.area,
        meta: {
          contact_id: cycle.contact_id, cycle_id: cycle.id, management_area: cycle.area,
          from_assigned_user_id: cycle.assigned_user_id, to_assigned_user_id: advisorId, source: 'mali_one',
        },
      } });
      return { changed: true };
    });
  }

  async listCycles(params: {
    area?: string; channel?: string; q?: string;
    view?: 'open' | 'closed' | 'review' | 'unassigned' | 'stale' | 'solo_contacto';
    page?: number; limit?: number;
  }) {
    const scope = this.leadScope(params.area);
    const page = params.page ?? 1;
    const limit = params.limit ?? 50;
    const view = params.view ?? 'open';
    const q = String(params.q ?? '').trim();
    const now = new Date();
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
    const conversationScope = conversationAccessWhere();
    const scoped: Prisma.education_lead_cyclesWhereInput[] = [];
    const segmentWhere = segmentAccessContactWhere();
    if (segmentWhere) scoped.push({ contact: { is: segmentWhere } });
    if (scope.onlyGeneral) scoped.push({ program_id: null, area: 'educacion' });
    else if (scope.program) scoped.push(this.programOrLegacyCycleFilter(scope.program));
    else scoped.push({ area: { in: scope.areas } });
    if (params.channel) scoped.push({ entries: { some: { channel: params.channel } } });
    if (q) {
      const match: Prisma.education_lead_cyclesWhereInput = {
        OR: [
          { contact: { is: contactSearchWhere(q) } },
          { contact: { is: { conversations: { some: {
            ...conversationScope,
            wa_username: { contains: q.replace(/^@/, ''), mode: 'insensitive' },
          } } } } },
          { entries: { some: { source_label: { contains: q, mode: 'insensitive' } } } },
        ],
      };
      const ids = await searchIds((take) => this.prisma.education_lead_cycles.findMany({
        where: { AND: [...scoped, match] }, select: { id: true }, take,
      }));
      scoped.push(ids ? { id: { in: ids } } : match);
    }
    const formLikeChannels = ['meta_lead_form', 'tiktok', 'widget'];
    const stateWhere: Record<string, Prisma.education_lead_cyclesWhereInput> = {
      open: { closed_at: null },
      closed: { closed_at: { not: null } },
      review: { closed_at: null, requires_review: true },
      unassigned: { closed_at: null, assigned_user_id: null },
      // RQ0016: sin gestión ~3 días (deadline o última interacción).
      stale: {
        closed_at: null,
        OR: [
          { inactivity_deadline_at: { not: null, lte: now } },
          { last_interaction_at: { lte: threeDaysAgo } },
        ],
      },
      // RQ0006: captación form/widget sin hilo vinculado.
      solo_contacto: {
        closed_at: null,
        conversation_links: { none: { unlinked_at: null } },
        entries: { some: { channel: { in: formLikeChannels } } },
      },
    };
    const baseWhere: Prisma.education_lead_cyclesWhereInput = scoped.length ? { AND: scoped } : {};
    const where: Prisma.education_lead_cyclesWhereInput = {
      AND: [baseWhere, stateWhere[view]],
    };
    const [total, items, open, closed, review, unassigned, stale, soloContacto] = await this.prisma.$transaction([
      this.prisma.education_lead_cycles.count({ where }),
      this.prisma.education_lead_cycles.findMany({
        where,
        orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          program: { select: { slug: true, label: true } },
          lead_status: { select: { id: true, label: true, slug: true } },
          assigned_user: {
            select: { id: true, first_name: true, last_name: true, email: true },
          },
          contact: {
            select: {
              id: true, person_id: true, name: true, last_name: true,
              phone: true, email: true, whatsapp_user_id: true,
              conversations: {
                where: { ...conversationScope, wa_username: { not: null } },
                orderBy: { updated_at: 'desc' }, take: 1,
                select: { wa_username: true },
              },
            },
          },
          conversation_links: {
            where: { unlinked_at: null, conversation: { is: conversationScope } },
            orderBy: { linked_at: 'desc' },
            take: 1,
            select: { conversation_id: true },
          },
          entries: {
            orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
            take: 20,
            select: {
              channel: true, source_label: true, assignment_rule: true,
              classification: true, occurred_at: true,
              origin: { select: { payload: true } },
            },
          },
        },
      }),
      this.prisma.education_lead_cycles.count({ where: { AND: [baseWhere, stateWhere.open] } }),
      this.prisma.education_lead_cycles.count({ where: { AND: [baseWhere, stateWhere.closed] } }),
      this.prisma.education_lead_cycles.count({ where: { AND: [baseWhere, stateWhere.review] } }),
      this.prisma.education_lead_cycles.count({ where: { AND: [baseWhere, stateWhere.unassigned] } }),
      this.prisma.education_lead_cycles.count({ where: { AND: [baseWhere, stateWhere.stale] } }),
      this.prisma.education_lead_cycles.count({ where: { AND: [baseWhere, stateWhere.solo_contacto] } }),
    ]);
    return {
      items: items.map((item) => {
        const latestEntry = item.entries[0];
        const cursoEntry = item.entries.find((entry) =>
          Boolean(cursoFromOriginPayload(entry.origin?.payload)));
        return {
          id: item.id,
          area: item.area,
          contact_id: item.contact_id,
          person_id: item.person_id,
          categoria: item.program?.slug ?? educationProgramOf(item.area),
          categoria_label: item.program?.label ?? null,
          curso_interes: cursoFromOriginPayload(cursoEntry?.origin?.payload),
          channel: latestEntry?.channel ?? null,
          source_label: latestEntry?.source_label ?? null,
          assignment_rule: latestEntry?.assignment_rule ?? null,
          classification: latestEntry?.classification ?? null,
          latest_capture_at: latestEntry?.occurred_at ?? null,
          started_at: item.started_at,
          last_interaction_at: item.last_interaction_at,
          closed_at: item.closed_at,
          promise_at: item.promise_at,
          lost_reason: item.lost_reason,
          assigned_user_id: item.assigned_user_id,
          assigned_user_label: item.assigned_user ? formatAdvisorLabel(item.assigned_user) : null,
          lead_status_id: item.lead_status_id,
          lead_status: item.lead_status,
          lead_score: item.lead_score,
          requires_review: item.requires_review,
          conversation_id: item.conversation_links[0]?.conversation_id ?? null,
          contacts: {
            id: item.contact.id,
            person_id: item.contact.person_id,
            name: item.contact.name,
            last_name: item.contact.last_name,
            phone: item.contact.phone,
            email: item.contact.email,
            whatsapp_user_id: item.contact.whatsapp_user_id,
            wa_username: item.contact.conversations[0]?.wa_username ?? null,
          },
        };
      }),
      counts: { open, closed, review, unassigned, stale, solo_contacto: soloContacto },
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
    };
  }

  async listAlertsForUser(user: {
    id: number;
    area: string;
    is_master?: boolean;
    email?: string;
    businessAccess?: {
      mode: 'all' | 'restricted';
      programIds: number[];
      categorySlugs: string[] | null;
      canonicalArea?: string;
    };
    allowedAreas?: string[];
  }, params?: { limit?: number }) {
    if (!(await this.isAttentionV1Enabled())) return { items: [] };
    // Solo avisar con área activa Educación (tampoco master en PAM/otras).
    if (!isEducationAttentionArea(user.area)) {
      return { items: [] };
    }
    const areas = [...EDUCATION_AREAS];
    if (!areas.length) return { items: [] };

    const access = user.businessAccess;
    const categoryFilter: Prisma.education_lead_alertsWhereInput =
      user.is_master || !access || access.mode === 'all'
        ? {}
        : {
            OR: [
              ...(access.programIds.length
                ? [{ program_id: { in: access.programIds } }]
                : []),
              ...(access.categorySlugs?.includes('general')
                ? [{ program_id: null }]
                : []),
            ],
          };
    if (
      !user.is_master &&
      access?.mode === 'restricted' &&
      !access.programIds.length &&
      !access.categorySlugs?.includes('general')
    ) {
      return { items: [] };
    }

    const limit = Math.min(Math.max(params?.limit ?? 30, 1), 100);
    const segmentWhere = segmentAccessContactWhere();
    const conversationScope = conversationAccessWhere();
    const alerts = await this.prisma.education_lead_alerts.findMany({
      where: {
        area: { in: areas },
        event_type: { in: [NEW_LEAD_ALERT_EVENT_TYPE, SLA_ALERT_EVENT_TYPE] },
        reads: { none: { user_id: user.id } },
        cycle: {
          closed_at: null,
          ...(segmentWhere ? { contact: { is: segmentWhere } } : {}),
          ...(currentBusinessAccess()?.ownUserId ? { assigned_user_id: user.id } : {}),
        },
        ...categoryFilter,
      },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: limit,
      include: {
        cycle: {
          select: {
            id: true,
            area: true,
            contact_id: true,
            program_id: true,
            assigned_user_id: true,
            contact: {
              select: { id: true, name: true, last_name: true, phone: true },
            },
            conversation_links: {
              where: { unlinked_at: null, conversation: { is: conversationScope } },
              orderBy: { linked_at: 'desc' },
              take: 1,
              select: { conversation_id: true },
            },
          },
        },
      },
    });
    return {
      items: alerts.map((alert) => ({
        id: alert.id,
        cycle_id: alert.cycle_id,
        area: alert.area,
        program_id: alert.program_id,
        event_type: alert.event_type,
        created_at: alert.created_at,
        contact_id: alert.cycle.contact_id,
        contact_name: [alert.cycle.contact.name, alert.cycle.contact.last_name]
          .filter(Boolean).join(' '),
        phone: alert.cycle.contact.phone,
        assigned_user_id: alert.cycle.assigned_user_id,
        conversation_id:
          alert.cycle.conversation_links[0]?.conversation_id ?? null,
      })),
    };
  }

  /**
   * Creates sla_first_reply alerts for open cycles past target business minutes
   * without first_human_reply_at. Unique (cycle_id, event_type) prevents duplicates.
   * Only cycles with started_at >= alerts_since (defaults to "now" on first run).
   * Purges historical SLA alerts from before that cutoff so the inbox is not flooded.
   */
  async createSlaFirstReplyAlerts(
    limit = 200,
  ): Promise<{ created: number; scanned: number; purged: number }> {
    if (!(await this.isAttentionV1Enabled())) {
      return { created: 0, scanned: 0, purged: 0 };
    }
    const now = new Date();
    const { config: slaConfig, since } = await ensureEducationSlaAlertsSince(
      this.prisma,
      now,
    );

    const purged = await this.prisma.education_lead_alerts.deleteMany({
      where: {
        event_type: SLA_ALERT_EVENT_TYPE,
        cycle: { started_at: { lt: since } },
      },
    });

    const startedBy = latestStartTimeForBreach(now, slaConfig);
    if (startedBy.getTime() < since.getTime()) {
      return { created: 0, scanned: 0, purged: purged.count };
    }

    const candidates = await this.prisma.education_lead_cycles.findMany({
      where: {
        area: { in: EDUCATION_AREAS },
        closed_at: null,
        first_human_reply_at: null,
        started_at: { gte: since, lte: startedBy },
        alerts: { none: { event_type: SLA_ALERT_EVENT_TYPE } },
      },
      orderBy: { started_at: 'asc' },
      take: limit,
      select: {
        id: true,
        area: true,
        program_id: true,
        business_area_id: true,
        started_at: true,
      },
    });
    let created = 0;
    for (const cycle of candidates) {
      if (!isSlaBreached(cycle.started_at, now, slaConfig)) continue;
      try {
        await this.prisma.education_lead_alerts.create({
          data: {
            cycle_id: cycle.id,
            business_area_id: cycle.business_area_id,
            program_id: cycle.program_id,
            area: cycle.area,
            event_type: SLA_ALERT_EVENT_TYPE,
          },
        });
        created += 1;
      } catch (error) {
        if (isUniqueViolation(error)) continue;
        throw error;
      }
    }
    return { created, scanned: candidates.length, purged: purged.count };
  }

  async markAlertRead(alertId: number, user: AuthUser) {
    const alert = await this.prisma.education_lead_alerts.findFirst({
      where: { id: alertId, area: user.area, cycle: cycleSegmentAccessWhere() },
      select: { cycle: { select: { area: true, program_id: true, program: { select: { slug: true } } } } },
    });
    if (!alert) throw new NotFoundException('Alerta no encontrada');
    this.assertCanAccessLeadContext(user, alert.cycle);
    await this.prisma.education_lead_alert_reads.upsert({
      where: { alert_id_user_id: { alert_id: alertId, user_id: user.id } },
      create: { alert_id: alertId, user_id: user.id },
      update: { read_at: new Date() },
    });
    return { ok: true };
  }

  /** Marca como leídas todas las alertas visibles para el usuario (no solo la página actual). */
  async markAllAlertsReadForUser(user: {
    id: number;
    area: string;
    is_master?: boolean;
    email?: string;
    businessAccess?: {
      mode: 'all' | 'restricted';
      programIds: number[];
      categorySlugs: string[] | null;
      canonicalArea?: string;
    };
    allowedAreas?: string[];
  }) {
    const listed = await this.listAlertsForUser(user, { limit: 100 });
    // Relist in batches until empty — listAlerts caps at 100.
    let marked = 0;
    let batch = listed.items;
    while (batch.length) {
      await this.prisma.$transaction(
        batch.map((alert) =>
          this.prisma.education_lead_alert_reads.upsert({
            where: {
              alert_id_user_id: { alert_id: alert.id, user_id: user.id },
            },
            create: { alert_id: alert.id, user_id: user.id },
            update: { read_at: new Date() },
          }),
        ),
      );
      marked += batch.length;
      if (batch.length < 100) break;
      const next = await this.listAlertsForUser(user, { limit: 100 });
      batch = next.items;
      if (marked > 5000) break;
    }
    return { ok: true, marked };
  }

  async setLeadAttributes(
    cycleId: number,
    values: Record<string, string>,
    actorEmail?: string,
    user?: AuthUser,
  ) {
    if (!(await this.isAttentionV1Enabled())) {
      throw new BadRequestException('Atención v1 no está activada en este entorno');
    }
    const cycle = await this.prisma.education_lead_cycles.findUnique({
      where: { id: cycleId, ...cycleSegmentAccessWhere() },
      select: {
        id: true,
        area: true,
        closed_at: true,
        program_id: true,
        program: { select: { slug: true } },
      },
    });
    if (!cycle) throw new NotFoundException('Lead no encontrado');
    if (user) this.assertCanAccessLeadContext(user, cycle);
    if (cycle.closed_at) throw new BadRequestException('No se editan atributos de un lead cerrado');
    const keys = Object.keys(values);
    if (!keys.length) return [];
    const defs = await this.prisma.contact_attribute_definitions.findMany({
      where: {
        area: cycle.area,
        owner_kind: 'lead',
        active: true,
        slug: { in: keys },
        ...(cycle.program_id != null
          ? { OR: [{ program_id: cycle.program_id }, { program_id: null }] }
          : { program_id: null }),
      },
    });
    const bySlug = new Map(defs.map((def) => [def.slug, def]));
    await this.prisma.$transaction(async (tx) => {
      for (const [slug, raw] of Object.entries(values)) {
        const def = bySlug.get(slug);
        if (!def) continue;
        if (def.program_id != null && def.program_id !== cycle.program_id) continue;
        await tx.education_lead_attributes.upsert({
          where: {
            cycle_id_definition_id: { cycle_id: cycleId, definition_id: def.id },
          },
          create: {
            cycle_id: cycleId,
            definition_id: def.id,
            attr_key: def.slug,
            attr_value: String(raw ?? ''),
          },
          update: { attr_value: String(raw ?? ''), updated_at: new Date() },
        });
      }
      await tx.audit_logs.create({
        data: {
          event_type: 'education.lead.attributes',
          message: `Atributos de lead ${cycleId} actualizados`,
          actor_email: actorEmail ?? user?.email ?? 'system@mali',
          area: cycle.area,
          meta: { cycle_id: cycleId, keys },
        },
      });
    });
    return this.prisma.education_lead_attributes.findMany({
      where: { cycle_id: cycleId },
      select: { attr_key: true, attr_value: true, definition_id: true },
    });
  }

  /**
   * Auto-expire only cycles that already have inactivity_deadline_at
   * (set by post-activation writers). Historical opens with NULL deadline
   * are excluded; close them via the reviewable historical batch script.
   */
  /** Route lead-owned attribute writes from contact save onto the open cycle. */
  async writeLeadAttributesFromContactSave(
    contactId: number,
    area: string,
    programId: number | null,
    values: Record<string, string>,
    actorEmail?: string,
  ) {
    const contact = await this.prisma.contacts.findFirst({
      where: { id: contactId, area },
      select: { person_id: true },
    });
    if (!contact) return [];
    const cycle = await this.prisma.education_lead_cycles.findFirst({
      where: exactOpenCycleWhere({
        personId: contact.person_id,
        area,
        programId,
      }),
      orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    if (!cycle) return [];
    return this.setLeadAttributes(cycle.id, values, actorEmail);
  }


}
