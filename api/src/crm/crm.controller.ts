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
import { CrmEducationStageDto } from './dto/crm-education-stage.dto';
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
import { fetchEducationSlaReport } from '../reports/education-sla-report.util';
import {
  EDUCATION_QUEUE_PAGE_SIZE,
  educationQueueSnapshotQuery,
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

class EducationDistributeDto {
  @Matches(/^(all|educacion(_[a-z][a-z0-9_]{0,9})?|[a-z][a-z0-9_]{0,9})$/)
  area!: string;
  @IsOptional() @IsIn(LEAD_CHANNELS) channel?: string;
  @IsOptional() @IsString() @MaxLength(120) q?: string;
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
  ) {}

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

  /** SLA primera respuesta (promedio / % / por asesor) para vitrina MALI ONE. */
  @Get('education/cycles/:id/history')
  async educationCycleHistory(@Param('id', ParseIntPipe) id: number) {
    const stages = await this.prisma.$queryRaw<Array<{ id: string; date: Date; previous: string; next: string; actor: string; note: string | null }>>`
      SELECT a.id::text, a.created_at AS date, COALESCE(f.slug, 'por_contactar') AS previous,
        COALESCE(t.slug, 'por_contactar') AS next, COALESCE(a.actor_email, 'mali-whatsapp') AS actor, a.meta->>'note' AS note
      FROM audit_logs a
      LEFT JOIN lead_status_definitions f ON f.id::text = a.meta->>'from_lead_status_id'
      LEFT JOIN lead_status_definitions t ON t.id::text = a.meta->>'to_lead_status_id'
      WHERE a.event_type = 'education.lead.management' AND a.meta->>'cycle_id' = ${String(id)}
        AND (a.meta->>'from_lead_status_id') IS DISTINCT FROM (a.meta->>'to_lead_status_id')
        -- Los cambios que vienen de MALI ONE ya están en su propio historial.
        AND (a.meta->>'source') IS DISTINCT FROM 'mali_one'
      ORDER BY a.created_at DESC, a.id DESC`;
    const chats = await this.prisma.$queryRaw<Array<{ id: number; date: Date; count: number }>>`
      SELECT m.conversation_id AS id, MAX(m.created_at) AS date, COUNT(*)::int AS count
      FROM chat_messages m WHERE EXISTS (
        SELECT 1 FROM education_lead_conversation_links l WHERE l.cycle_id = ${id}
        AND l.conversation_id = m.conversation_id AND m.created_at >= l.linked_at
        AND (l.unlinked_at IS NULL OR m.created_at <= l.unlinked_at)
      ) GROUP BY m.conversation_id ORDER BY date DESC`;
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
  async educationManagementCatalogs() {
    return { ok: true, data: await this.educationWorkflow.catalogs() };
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

  /** Alta manual ONE (RQ0015): histórico / llamada / orgánico. 409 si ya existe. */
  @Post('education/leads/manual')
  async educationManualLead(@Body() body: EducationManualLeadDto) {
    return { ok: true, data: await this.leads.createManualEducationLead(body) };
  }

  @Post('education/distribute')
  async educationDistribute(@Body() body: EducationDistributeDto) {
    return { ok: true, data: await this.educationWorkflow.distribute(body) };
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
