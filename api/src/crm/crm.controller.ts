import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AdminUsersService } from '../admin/admin-users.service';
import { CrmServiceTokenGuard } from './crm-service-token.guard';
import { CrmService } from './crm.service';
import {
  CrmCreateAttributeDefinitionDto,
  CrmUpdateAttributeDefinitionDto,
} from './dto/crm-attribute-definition.dto';
import { CrmAudienceBodyDto } from './dto/crm-audience-body.dto';
import { CrmAudienceQueryDto } from './dto/crm-audience-query.dto';
import { CrmContactsQueryDto } from './dto/crm-contacts-query.dto';
import { CrmEducationLeadsQueryDto } from './dto/crm-education-leads-query.dto';
import { CrmEducationCyclesQueryDto } from './dto/crm-education-cycles-query.dto';
import { CrmEnsureAttributeDefinitionsDto } from './dto/crm-ensure-attribute-definitions.dto';
import { CrmIngestOriginDto } from './dto/crm-ingest-origin.dto';
import { CrmPatchContactDto } from './dto/crm-patch-contact.dto';
import { ownerReview } from '../leads/education-owner-review';
import { CrmEducationAssigneeDto, CrmEducationContactDto, CrmEducationCycleIdsDto, CrmEducationProgramDto, CrmEducationStageDto, CrmEducationUserDto } from './dto/crm-education-stage.dto';
import { CrmSyncContactDto } from './dto/crm-sync-contact.dto';
import { CrmSendTemplateDto } from './dto/crm-send-template.dto';
import { LeadsService } from '../leads/leads.service';
import { EducationLeadWorkflowService } from '../leads/education-lead-workflow.service';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min, ValidateNested } from 'class-validator';
import { educationProgramOf, isEducationAreaSlug } from '../config/education-scope';
import { Type } from 'class-transformer';
import type { LeadChannel } from '../leads/leads.types';
import { BadRequestException } from '@nestjs/common';
import { LEAD_CHANNELS, MANUAL_LEAD_SOURCE_KEYS } from '../leads/leads.types';
import { PrismaService } from '../prisma/prisma.service';
import { cycleConversationSql } from '../leads/education-lead-lifecycle.util';
import { fetchEducationSlaReport } from '../reports/education-sla-report.util';
import {
  EDUCATION_QUEUE_PAGE_SIZE,
  educationQueueSnapshotQuery,
  educationUnreadCyclesQuery,
  type EducationQueueCycleRow,
} from './education-queue-snapshot';

class PamWelcomeDeliveryDto {
  @IsArray()
  @ArrayMaxSize(100)
  @Matches(/^wamid\.[A-Za-z0-9+/_=-]+$/, { each: true })
  @MaxLength(150, { each: true })
  message_ids!: string[];
}

class EducationManagementDto {
  @IsOptional() @IsInt() @Min(1) assigned_user_id?: number | null;
  @IsOptional() @IsInt() @Min(1) lead_status_id?: number | null;
  @IsOptional() @IsInt() @Min(1) lead_id?: number;
  @IsOptional() @IsString() @MaxLength(120) actor_email?: string;
  /** ISO date for estado promesa. */
  @IsOptional() @IsString() @MaxLength(40) promise_at?: string | null;
  /** Motivo al pasar a perdido. */
  @IsOptional() @IsString() @MaxLength(64) lost_reason?: string | null;
}

class EducationReviewDto {
  @IsIn(['open_new', 'keep_existing', 'dismiss']) action!: 'open_new' | 'keep_existing' | 'dismiss';
  @IsOptional() @IsString() @MaxLength(120) actor_email?: string;
}

class EducationCreateStatusDto {
  @IsIn(['educacion']) area!: string;
  @IsString() @MaxLength(50) slug!: string;
  @IsString() @MaxLength(120) label!: string;
  @IsOptional() @IsInt() sort_order?: number;
  @IsOptional() @IsBoolean() is_default?: boolean;
  @IsOptional() @IsBoolean() is_terminal?: boolean;
}

class EducationUpdateStatusDto {
  @IsIn(['educacion']) area!: string;
  @IsOptional() @IsString() @MaxLength(120) label?: string;
  @IsOptional() @IsInt() sort_order?: number;
  @IsOptional() @IsBoolean() is_default?: boolean;
  @IsOptional() @IsBoolean() is_terminal?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

class EducationSlaQueryDto {
  @IsOptional()
  @Matches(/^(all|educacion(_[a-z][a-z0-9_]{0,9})?|[a-z][a-z0-9_]{0,9})$/)
  area?: string;
  @IsOptional() @IsString() @MaxLength(10) from?: string;
  @IsOptional() @IsString() @MaxLength(10) to?: string;
}

class EducationManualLeadDto {
  @IsIn([...MANUAL_LEAD_SOURCE_KEYS]) source_key!: string;
  @IsIn(['ca', 'ep', 'educacion_ca', 'educacion_ep']) categoria!: string;
  @IsString() @MaxLength(150) name!: string;
  @IsOptional() @IsString() @MaxLength(150) last_name?: string;
  @IsOptional() @IsString() @MaxLength(32) phone?: string;
  @IsOptional() @IsString() @MaxLength(255) email?: string;
  @IsOptional() @IsString() @MaxLength(32) dni?: string;
  @IsOptional() @IsString() @MaxLength(200) curso?: string;
  @IsOptional() @IsString() @MaxLength(120) actor_email?: string;
}

function slaCategoriesFromArea(area?: string): string[] | null {
  const selected = String(area ?? 'all').trim().toLowerCase() || 'all';
  if (selected === 'educacion_ca') return ['ca'];
  if (selected === 'educacion_ep') return ['ep'];
  if (selected === 'educacion') return ['general'];
  const program = educationProgramOf(selected);
  if (program) return [program];
  return null;
}

@Controller('crm')
@UseGuards(CrmServiceTokenGuard)
export class CrmController {
  constructor(
    private readonly crm: CrmService,
    private readonly leads: LeadsService,
    private readonly educationWorkflow: EducationLeadWorkflowService,
    private readonly prisma: PrismaService,
    private readonly adminUsers: AdminUsersService,
  ) {}

  /** Fase 4: reenvía a MALI ONE las llegadas históricas por tandas. Sin apply=1 solo cuenta. */
  @Post('education/one-arrivals/backfill')
  @HttpCode(200)
  async backfillOneArrivals(
    @Query('after') after?: string, @Query('limit') limit?: string, @Query('apply') apply?: string,
  ) {
    const data = await this.educationWorkflow.backfillArrivalsToOne({
      after: Number(after) || 0, limit: Number(limit) || undefined, apply: apply === '1' || apply === 'true',
    });
    return { ok: true, data };
  }

  /** Upsert contact from MALI ONE product (PamRegistration). */
  @Post('sync')
  async sync(@Body() body: CrmSyncContactDto) {
    const data = await this.crm.syncFromProduct(body);
    return { ok: true, data };
  }

  @Post('pam/welcome-delivery')
  @HttpCode(200)
  async pamWelcomeDelivery(@Body() body: PamWelcomeDeliveryDto) {
    return { ok: true, data: await this.crm.findPamWelcomeDelivery(body.message_ids) };
  }

  /** Plantilla WhatsApp transaccional (p. ej. bienvenida PAM desde MALI ONE). */
  @Post('send-template')
  async sendTemplate(@Body() body: CrmSendTemplateDto) {
    const data = await this.crm.sendProductTemplate(body);
    return { ok: true, data };
  }

  /**
   * Ingest lead origin (widget / multichannel). No lead-campaign attributes.
   * Match global de persona: identidad de WhatsApp, teléfono, DNI, correo.
   */
  @Post('origins')
  async ingestOrigin(@Body() body: CrmIngestOriginDto) {
    const channel = String(body.channel || '').trim() as LeadChannel;
    if (!(LEAD_CHANNELS as readonly string[]).includes(channel)) {
      throw new BadRequestException(`channel inválido: ${body.channel}`);
    }
    const requested = String(body.area || 'ti').trim().toLowerCase();
    const program = educationProgramOf(body.categoria) || educationProgramOf(requested);
    const area =
      program || requested === 'educacion' || isEducationAreaSlug(requested)
        ? 'educacion'
        : requested;
    const data = await this.leads.upsertOrigin({
      area,
      program_slug: program,
      channel,
      external_id: body.external_id,
      source_key: body.source_key,
      source_label: body.source_label,
      payload: body.payload,
      contact: {
        name: body.name,
        last_name: body.last_name,
        phone: body.phone,
        email: body.email,
        dni: body.dni,
        opt_in: body.opt_in,
        opt_in_email: body.opt_in_email,
      },
    });
    return { ok: true, data };
  }

  /** Email audience for mailing (opt_in_email + valid email). Legacy single segment. */
  @Get('audience')
  async audience(@Query() query: CrmAudienceQueryDto) {
    const data = await this.crm.listAudience(query);
    return { ok: true, data };
  }

  /**
   * Email audience with multi-segment include/exclude (MALI ONE campaigns).
   * Same response shape as GET /audience.
   */
  @Post('audience')
  async audiencePost(@Body() body: CrmAudienceBodyDto) {
    const data = await this.crm.listAudience(body);
    return { ok: true, data };
  }

  /** Full PAM contact list for MALI ONE CRM view. */
  @Get('education/contacts')
  async educationContacts(@Query() query: CrmContactsQueryDto) {
    const data = await this.crm.listEducationContacts(query);
    return { ok: true, data };
  }

  @Get('education/leads')
  async educationLeads(@Query() query: CrmEducationLeadsQueryDto) {
    const data = await this.educationWorkflow.listEntries(query);
    return { ok: true, data };
  }

  /** Open opportunities (ciclo = lead), independent of entries list. */
  @Get('education/cycles')
  async educationCycles(@Query() query: CrmEducationCyclesQueryDto) {
    const data = await this.educationWorkflow.listCycles(query);
    return { ok: true, data };
  }

  @Get('education/queue-snapshot')
  async educationQueueSnapshot(@Query('after') raw = '0') {
    const after = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(after) || after > 2147483647) {
      throw new BadRequestException('Cursor inválido');
    }
    const items = await this.prisma.$queryRaw<EducationQueueCycleRow[]>(
      educationQueueSnapshotQuery(after, EDUCATION_QUEUE_PAGE_SIZE + 1),
    );
    const hasMore = items.length > EDUCATION_QUEUE_PAGE_SIZE;
    if (hasMore) items.pop();
    return { ok: true, data: { items, next: hasMore ? items.at(-1)?.id ?? null : null } };
  }

  /** Solo ids de ciclos abiertos con inbox no leído — para Pendientes en MALI ONE. */
  @Get('education/unread-cycles')
  async educationUnreadCycles() {
    const items = await this.prisma.$queryRaw<Array<{ id: number; contact_id: number }>>(
      educationUnreadCyclesQuery(),
    );
    return { ok: true, data: { items } };
  }

  /** Historial de la persona del ciclo (todos sus ciclos y chats de la misma área de negocio) para MALI ONE. */
  @Get('education/cycles/:id/history')
  async educationCycleHistory(@Param('id', ParseIntPipe) id: number) {
    const stages = await this.prisma.$queryRaw<Array<{ id: string; date: Date; previous: string; next: string; actor: string; note: string | null }>>`
      SELECT a.id::text, a.created_at AS date, COALESCE(f.slug, 'por_contactar') AS previous,
        COALESCE(t.slug, 'por_contactar') AS next, COALESCE(a.actor_email, 'mali-whatsapp') AS actor, a.meta->>'note' AS note
      FROM audit_logs a
      -- El cambio desde el chat (contact.lead_status) guarda from_status_id/to_status_id.
      LEFT JOIN lead_status_definitions f ON f.id::text = COALESCE(a.meta->>'from_lead_status_id', a.meta->>'from_status_id')
      LEFT JOIN lead_status_definitions t ON t.id::text = COALESCE(a.meta->>'to_lead_status_id', a.meta->>'to_status_id')
      WHERE a.event_type IN ('education.lead.management', 'contact.lead_status')
        AND a.meta->>'cycle_id' IN (SELECT o.id::text FROM education_lead_cycles c
          JOIN education_lead_cycles o ON o.person_id = c.person_id WHERE c.id = ${id})
        AND COALESCE(a.meta->>'from_lead_status_id', a.meta->>'from_status_id')
          IS DISTINCT FROM COALESCE(a.meta->>'to_lead_status_id', a.meta->>'to_status_id')
        -- Los cambios que vienen de MALI ONE ya están en su propio historial.
        AND (a.meta->>'source') IS DISTINCT FROM 'mali_one'
      ORDER BY a.created_at DESC, a.id DESC`;
    // Todos los chats de la persona en el área, con todos sus mensajes (también los de fuera del ciclo).
    const chats = await this.prisma.$queryRaw<Array<{ id: number; date: Date; count: number; line_phone: string | null; line_program: string | null }>>`
      WITH convs AS (
        SELECT l.conversation_id AS id FROM education_lead_cycles c
        JOIN education_lead_cycles o ON o.person_id = c.person_id
        JOIN education_lead_conversation_links l ON l.cycle_id = o.id WHERE c.id = ${id}
        UNION
        SELECT v.id FROM education_lead_cycles c
        JOIN contacts ct ON ct.person_id = c.person_id
        JOIN conversations v ON v.contact_id = ct.id AND v.business_area_id = c.business_area_id
        WHERE c.id = ${id}
      )
      SELECT v.id, COALESCE(MAX(m.created_at), v.last_message_at) AS date, COUNT(m.id)::int AS count,
        -- Número y programa de la línea: la ficha de ONE muestra a qué números escribió la persona.
        w.display_phone_number AS line_phone, COALESCE(p.slug, NULLIF(BTRIM(w.program_key), ''), 'general') AS line_program
      FROM convs JOIN conversations v ON v.id = convs.id
      LEFT JOIN whatsapp_lines w ON w.id = v.whatsapp_line_id
      LEFT JOIN business_programs p ON p.id = w.program_id
      LEFT JOIN chat_messages m ON m.conversation_id = v.id
      GROUP BY v.id, v.last_message_at, w.display_phone_number, p.slug, w.program_key ORDER BY date DESC`;
    // Asesores que ya escribieron por este lead, también si el ciclo ya se cerró aquí: ONE no se lo quita solo.
    // Las 24 h previas cuentan quien respondió antes de «Iniciar ciclo».
    const replies = await this.prisma.$queryRaw<Array<{ email: string; at: Date }>>`
      SELECT lower(u.email) AS email, max(m.created_at) AS at
      FROM education_lead_cycles c
      JOIN contacts ct ON ct.person_id = c.person_id
      JOIN conversations v ON v.contact_id = ct.id AND v.business_area_id = c.business_area_id
      LEFT JOIN whatsapp_lines w ON w.id = v.whatsapp_line_id
      JOIN chat_messages m ON m.conversation_id = v.id AND m.created_at >= c.started_at - interval '24 hours'
      JOIN users u ON u.id = CASE WHEN m.raw_payload->'_mali_sender'->>'user_id' ~ '^[0-9]{1,9}$'
        THEN (m.raw_payload->'_mali_sender'->>'user_id')::integer END
      WHERE c.id = ${id} AND c.program_id IS NOT DISTINCT FROM w.program_id AND m.direction = 'outbound' AND NOT m.is_ai
        AND m.message_type NOT IN ('system', 'reaction', 'unsupported', 'campaign')
      GROUP BY u.email ORDER BY at DESC`;
    return {
      ok: true,
      data: {
        stages: stages.map((row) => ({
          ...row,
          date: row.date.toISOString(),
        })),
        chats: chats.map((row) => ({
          ...row,
          date: row.date.toISOString(),
        })),
        replies: replies.map((row) => ({ ...row, at: row.at.toISOString() })),
      },
    };
  }

  @Get('education/sla')
  async educationSla(@Query() query: EducationSlaQueryDto) {
    const data = await fetchEducationSlaReport(this.prisma, {
      from: query.from,
      to: query.to,
      categories: slaCategoriesFromArea(query.area),
    });
    return { ok: true, data };
  }

  @Post('education/attention/start')
  async educationStartAttention(
    @Body() body: { contact_id: number; area: string; program_id?: number | null; conversation_id?: number | null; actor_email?: string },
  ) {
    const data = await this.educationWorkflow.startAttention({
      contactId: body.contact_id,
      area: body.area,
      programId: body.program_id ?? null,
      conversationId: body.conversation_id ?? null,
      actorEmail: body.actor_email,
    });
    return { ok: true, data };
  }

  @Get('education/management-catalogs')
  async educationManagementCatalogs(@Query('readonly') readOnly?: string) {
    return { ok: true, data: await this.educationWorkflow.catalogs(readOnly === '1') };
  }

  /** Personas con su rol y equipo: MALI ONE autoriza el CRM Educación con esta lista. */
  @Get('education/users')
  async educationUsers() {
    return { ok: true, data: await this.adminUsers.educationDirectory() };
  }

  @Patch('education/users/:id')
  async educationUpdateUser(@Param('id', ParseIntPipe) id: number, @Body() body: CrmEducationUserDto) {
    return { ok: true, data: await this.adminUsers.updateFromOne(id, body) };
  }

  @Get('education/statuses')
  async educationStatuses() {
    const statuses = await this.leads.listStatuses('educacion', {
      includeInactive: true,
    });
    return { ok: true, data: statuses };
  }

  @Post('education/statuses')
  async educationCreateStatus(@Body() body: EducationCreateStatusDto) {
    const { area, ...status } = body;
    return { ok: true, data: await this.leads.createStatus(area, status) };
  }

  @Patch('education/statuses/:id')
  async educationUpdateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: EducationUpdateStatusDto,
  ) {
    const { area, ...status } = body;
    return { ok: true, data: await this.leads.updateStatus(area, id, status) };
  }

  @Patch('education/contacts/:id/management')
  async educationManagement(
    @Param('id', ParseIntPipe) id: number,
    @Query('area') area: string,
    @Body() body: EducationManagementDto,
  ) {
    return { ok: true, data: await this.educationWorkflow.updateManagement(id, area, body) };
  }

  /** Etapa decidida en MALI ONE (cola de sincronización ONE → WA). */
  @Patch('education/cycles/:id/stage')
  async educationCycleStage(@Param('id', ParseIntPipe) id: number, @Body() body: CrmEducationStageDto) {
    return {
      ok: true,
      data: await this.educationWorkflow.applyStageFromOne({
        cycleId: id, stageSlug: body.stage_slug, actorEmail: body.actor_email,
      }),
    };
  }

  /** Datos confirmados del cliente cuando él mismo es el alumno (cola de sincronización ONE → WA). */
  @Patch('education/cycles/:id/contact')
  async educationCycleContact(@Param('id', ParseIntPipe) id: number, @Body() body: CrmEducationContactDto) {
    return { ok: true, data: await this.educationWorkflow.applyContactFromOne(id, body) };
  }

  /** Asesor decidido en MALI ONE (cola de sincronización ONE → WA). */
  @Post('education/cycles/owner-review')
  async educationOwnerReview(@Body() body: CrmEducationCycleIdsDto) {
    return { ok: true, data: await ownerReview(this.prisma, body.ids) };
  }

  /** Línea (CA o EP) que MALI ONE dedujo del curso. */
  @Patch('education/cycles/:id/program')
  async educationCycleProgram(@Param('id', ParseIntPipe) id: number, @Body() body: CrmEducationProgramDto) {
    return { ok: true, data: await this.educationWorkflow.applyProgramFromOne(id, body.program_slug) };
  }

  @Patch('education/cycles/:id/assignee')
  async educationCycleAssignee(@Param('id', ParseIntPipe) id: number, @Body() body: CrmEducationAssigneeDto) {
    return {
      ok: true,
      data: await this.educationWorkflow.applyAssigneeFromOne({
        cycleId: id, advisorEmail: body.advisor_email, actorEmail: body.actor_email, reviewVersion: body.review_version,
        joined: body.joined,
      }),
    };
  }

  /**
   * Último mensaje escrito por un asesor en los chats de cada ciclo (conciliación de asesores en ONE).
   * Sale de conversation.reply, el mismo registro que WA usa para saber quién respondió.
   */
  @Post('education/cycles/last-replies')
  async educationCycleLastReplies(@Body() body: CrmEducationCycleIdsDto) {
    const rows = await this.prisma.$queryRaw<Array<{ cycle_id: number; email: string; at: Date }>>`
      SELECT DISTINCT ON (c.id) c.id AS cycle_id, lower(a.actor_email) AS email, a.created_at AS at
      FROM education_lead_cycles c
      JOIN conversations v ON ${cycleConversationSql('c', 'v')}
      JOIN audit_logs a ON a.event_type = 'conversation.reply'
        AND a.meta->>'conversation_id' = v.id::text AND a.actor_email LIKE '%@%'
        AND a.created_at >= c.started_at
      WHERE c.id = ANY(${body.ids}::int[])
      ORDER BY c.id, a.created_at DESC`;
    return { ok: true, data: rows.map(row => ({ ...row, at: row.at.toISOString() })) };
  }

  /** Alta manual ONE (RQ0015): histórico / llamada / orgánico. 409 si ya existe. */
  @Post('education/leads/manual')
  async educationManualLead(@Body() body: EducationManualLeadDto) {
    return { ok: true, data: await this.leads.createManualEducationLead(body) };
  }

  @Patch('education/entries/:id/review')
  async educationReview(
    @Param('id', ParseIntPipe) id: number,
    @Query('area') area: string,
    @Body() body: EducationReviewDto,
  ) {
    return { ok: true, data: await this.educationWorkflow.reviewEntry(id, area, body.action, body.actor_email) };
  }

  /** Full PAM contact list for MALI ONE CRM view. */
  @Get('contacts')
  async contacts(@Query() query: CrmContactsQueryDto) {
    const data = await this.crm.listContacts(query);
    return { ok: true, data };
  }

  @Patch('contacts/:id')
  async patchContact(
    @Param('id', ParseIntPipe) id: number,
    @Query('area') area: string | undefined,
    @Body() body: CrmPatchContactDto,
  ) {
    const data = await this.crm.patchContact(id, area, body);
    return { ok: true, data };
  }

  @Get('attribute-definitions')
  async listAttributeDefinitions(@Query('area') area?: string) {
    const data = await this.crm.listAttributeDefinitions(area);
    return { ok: true, data };
  }

  @Get('segments')
  async listSegments(@Query('area') area?: string) {
    const data = await this.crm.listSegments(area);
    return { ok: true, data };
  }

  @Post('attribute-definitions')
  async createAttributeDefinition(
    @Body() body: CrmCreateAttributeDefinitionDto,
  ) {
    const data = await this.crm.createAttributeDefinition(body);
    return { ok: true, data };
  }

  @Post('attribute-definitions/ensure')
  async ensureAttributeDefinitions(
    @Body() body: CrmEnsureAttributeDefinitionsDto,
  ) {
    const data = await this.crm.ensureAttributeDefinitions(body);
    return { ok: true, data };
  }

  @Patch('attribute-definitions/:id')
  async updateAttributeDefinition(
    @Param('id', ParseIntPipe) id: number,
    @Query('area') area: string | undefined,
    @Body() body: CrmUpdateAttributeDefinitionDto,
  ) {
    const data = await this.crm.updateAttributeDefinition(id, area, body);
    return { ok: true, data };
  }
}
