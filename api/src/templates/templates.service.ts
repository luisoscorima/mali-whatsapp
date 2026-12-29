import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/auth.types';
import { AuditEvent } from '../audit/audit-events';
import { auditActor } from '../audit/audit-actor.util';
import { AuditLogService } from '../audit/audit-log.service';
import { PrismaService } from '../prisma/prisma.service';
import { lineAccess } from '../business-model/business-access.context';
import { visibleConversationWhere } from '../config/business-scope';
import {
  CreateTemplateDto,
  UpdateTemplateDto,
  UpdateTemplateFlagsDto,
  ValidateTemplateDto,
} from './dto/template.dto';
import {
  buildTemplateBuilderState,
  compileTemplateBuilderPayload,
  normalizeBuilderPayload,
  normalizeTemplateName,
  parseStoredPlaceholderAliases,
  TEMPLATE_NAME_REGEX,
} from './template-builder.util';
import { downloadTemplateMediaFromUrl } from './template-media.util';
import {
  extractTemplateDisplayContent,
  extractTemplateSearchText,
} from './template-display.util';
import { templateStatusAllowsEdit } from './template-status.util';
import { buildTemplateDefinition } from './template-definition.util';
import type {
  TemplateAccount,
  TemplateCreateResult,
  TemplateDefinition,
  TemplateDetail,
  TemplateListItem,
  SendableTemplateListItem,
  TemplateSyncResult,
  TemplateUsage,
  TemplateValidateResult,
} from './templates.types';
import {
  createMessageTemplateOnWaba,
  fetchAllMessageTemplates,
  getConfiguredWhatsAppCatalogLines,
  getWhatsAppCredentialsForArea,
  resolveWabaId,
  uploadTemplateHeaderHandle,
} from './whatsapp-meta.util';
import {
  fetchTemplateSummary,
  templateCampaignAccessSql,
  type TemplateSummary,
} from './template-analytics.util';
import { businessReadScope } from '../config/areas';

function toIso(value: Date | null | undefined): string | null {
  if (!value) return null;
  return value.toISOString();
}

type TemplateTarget = {
  metaWabaId: string;
  token: string;
  localWabaId: number;
};

type TemplateListOptions = {
  whatsappLineId?: number | null;
  conversationId?: number | null;
};

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  async list(
    area: AuthUser['area'],
    options: TemplateListOptions = {},
  ): Promise<TemplateListItem[]> {
    const wabaId = await this.resolveFilterWabaId(area, options);
    const rows = await this.prisma.whatsapp_templates.findMany({
      where: {
        area,
        ...(wabaId != null ? { whatsapp_waba_id: wabaId } : {}),
      },
      orderBy: [{ id: 'desc' }],
      select: {
        id: true,
        name: true,
        language: true,
        category: true,
        status: true,
        rejection_reason: true,
        submitted_at: true,
        synced_at: true,
        active: true,
        whatsapp_waba_id: true,
        components_json: true,
      },
    });
    return rows.map((row) => {
      const { components_json, ...rest } = row;
      return {
        ...rest,
        search_text: extractTemplateSearchText(components_json),
        submitted_at: toIso(row.submitted_at),
        synced_at: row.synced_at.toISOString(),
      };
    });
  }

  async listSendable(
    area: AuthUser['area'],
    options: TemplateListOptions = {},
  ): Promise<SendableTemplateListItem[]> {
    const wabaId = await this.resolveFilterWabaId(area, options);
    return this.prisma.whatsapp_templates.findMany({
      where: {
        area,
        status: 'APPROVED',
        active: true,
        ...(wabaId != null ? { whatsapp_waba_id: wabaId } : {}),
      },
      orderBy: [{ name: 'asc' }, { language: 'asc' }],
      select: {
        id: true,
        name: true,
        language: true,
        category: true,
        status: true,
        active: true,
      },
    });
  }

  async getSendableDefinition(area: AuthUser['area'], id: number): Promise<TemplateDefinition> {
    const row = await this.prisma.whatsapp_templates.findFirst({
      where: { id, area, status: 'APPROVED', active: true },
      select: {
        id: true,
        name: true,
        language: true,
        category: true,
        status: true,
        components_json: true,
        placeholder_aliases_json: true,
      },
    });
    if (!row) {
      throw new NotFoundException('Plantilla no encontrada o no disponible');
    }
    return buildTemplateDefinition(row);
  }

  /** Cuentas de Meta del área con líneas activas que el usuario puede ver. */
  async listAccounts(area: AuthUser['area']): Promise<TemplateAccount[]> {
    const access = lineAccess();
    const lines = await this.prisma.whatsapp_lines.findMany({
      where: {
        active: true,
        business_area: { slug: businessReadScope(area).canonicalArea },
        waba: { active: true },
        ...(access ? { id: { in: access.lineIds } } : {}),
      },
      orderBy: { id: 'asc' },
      select: {
        is_default: true,
        waba: { select: { id: true, label: true } },
        program: { select: { label: true } },
      },
    });
    const accounts = new Map<number, TemplateAccount>();
    for (const line of lines) {
      const account = accounts.get(line.waba.id) ?? {
        ...line.waba,
        is_default: false,
        programs: [],
        line_count: 0,
      };
      const program = line.program?.label ?? 'General';
      if (!account.programs.includes(program)) account.programs.push(program);
      account.is_default ||= line.is_default;
      account.line_count += 1;
      accounts.set(line.waba.id, account);
    }
    return [...accounts.values()];
  }

  async getSummary(area: AuthUser['area']): Promise<TemplateSummary> {
    return fetchTemplateSummary(this.prisma, area);
  }

  async getById(
    area: AuthUser['area'],
    id: number,
  ): Promise<TemplateDetail> {
    const row = await this.prisma.whatsapp_templates.findFirst({
      where: { id, area },
      select: {
        id: true,
        meta_id: true,
        name: true,
        language: true,
        category: true,
        status: true,
        rejection_reason: true,
        submitted_at: true,
        synced_at: true,
        active: true,
        whatsapp_waba_id: true,
        components_json: true,
        placeholder_aliases_json: true,
      },
    });
    if (!row) {
      throw new NotFoundException('Plantilla no encontrada');
    }
    const usage = await this.loadUsage(
      area,
      row.name,
      row.placeholder_aliases_json,
    );
    return this.mapDetailRow(row, usage);
  }

  async getDefinition(
    area: AuthUser['area'],
    id: number,
  ): Promise<TemplateDefinition> {
    const row = await this.prisma.whatsapp_templates.findFirst({
      where: { id, area },
      select: {
        id: true,
        name: true,
        language: true,
        category: true,
        status: true,
        components_json: true,
        placeholder_aliases_json: true,
      },
    });
    if (!row) {
      throw new NotFoundException('Plantilla no encontrada');
    }
    return buildTemplateDefinition(row);
  }

  async validateBuilder(
    area: AuthUser['area'],
    dto: ValidateTemplateDto,
  ): Promise<TemplateValidateResult> {
    try {
      await this.compileBuilder(dto.builder, () =>
        this.resolveRequestedTarget(area, dto.whatsapp_waba_id),
      );
      return { valid: true };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Plantilla no válida';
      throw new BadRequestException(message);
    }
  }

  async create(
    area: AuthUser['area'],
    userId: number,
    dto: CreateTemplateDto,
  ): Promise<TemplateCreateResult> {
    const name = normalizeTemplateName(dto.name);
    const language = String(dto.language || 'es').trim();
    const category = String(dto.category || 'MARKETING')
      .trim()
      .toUpperCase();

    if (!TEMPLATE_NAME_REGEX.test(name)) {
      throw new BadRequestException(
        'El nombre debe ir en snake_case (solo letras minúsculas, números y guion bajo).',
      );
    }

    const target = await this.resolveRequestedTarget(
      area,
      dto.whatsapp_waba_id,
    );

    if (dto.source_template_id) {
      const source = await this.prisma.whatsapp_templates.findFirst({
        where: { id: dto.source_template_id, area },
        select: { name: true, language: true, whatsapp_waba_id: true },
      });
      if (
        source &&
        source.whatsapp_waba_id === target.localWabaId &&
        source.name.toLowerCase() === name &&
        source.language === language
      ) {
        throw new ConflictException(
          'Para crear una nueva versión usa otro nombre o idioma distinto al original.',
        );
      }
    }

    const { components, placeholderAliases, status, metaId } =
      await this.compileAndSubmitToMeta(target, dto.builder, {
        name,
        language,
        category,
      });

    const row = await this.prisma.whatsapp_templates.upsert({
      where: {
        whatsapp_waba_id_name_language: {
          whatsapp_waba_id: target.localWabaId,
          name,
          language,
        },
      },
      create: {
        area,
        whatsapp_waba_id: target.localWabaId,
        meta_id: metaId,
        name,
        language,
        category,
        status,
        components_json: components as Prisma.InputJsonValue,
        placeholder_aliases_json:
          (placeholderAliases as Prisma.InputJsonValue) ?? Prisma.JsonNull,
        submitted_at: new Date(),
        submitted_by: userId,
        rejection_reason: null,
      },
      update: {
        meta_id: metaId,
        category,
        status,
        components_json: components as Prisma.InputJsonValue,
        placeholder_aliases_json:
          (placeholderAliases as Prisma.InputJsonValue) ?? Prisma.JsonNull,
        submitted_at: new Date(),
        submitted_by: userId,
        rejection_reason: null,
        synced_at: new Date(),
      },
      select: { id: true, status: true, meta_id: true },
    });

    return { id: row.id, status: row.status };
  }

  async update(
    area: AuthUser['area'],
    userId: number,
    id: number,
    dto: UpdateTemplateDto,
  ): Promise<TemplateCreateResult> {
    const existing = await this.prisma.whatsapp_templates.findFirst({
      where: { id, area },
    });
    if (!existing) {
      throw new NotFoundException('Plantilla no encontrada');
    }
    if (!templateStatusAllowsEdit(existing.status)) {
      throw new BadRequestException(
        'Esta plantilla no se puede editar en su estado actual',
      );
    }

    const target = await this.resolveTarget(area, existing.whatsapp_waba_id);

    const category = String(dto.category || existing.category || 'MARKETING')
      .trim()
      .toUpperCase();

    const { components, placeholderAliases, status, metaId } =
      await this.compileAndSubmitToMeta(target, dto.builder, {
        name: existing.name,
        language: existing.language,
        category,
      });

    const row = await this.prisma.whatsapp_templates.update({
      where: { id },
      data: {
        meta_id: metaId,
        category,
        status,
        components_json: components as Prisma.InputJsonValue,
        placeholder_aliases_json:
          (placeholderAliases as Prisma.InputJsonValue) ?? Prisma.JsonNull,
        rejection_reason: null,
        submitted_at: new Date(),
        submitted_by: userId,
        synced_at: new Date(),
      },
      select: { id: true, status: true },
    });

    return { id: row.id, status: row.status };
  }

  async updateFlags(
    area: AuthUser['area'],
    id: number,
    dto: UpdateTemplateFlagsDto,
  ): Promise<TemplateDetail> {
    const existing = await this.prisma.whatsapp_templates.findFirst({
      where: { id, area },
    });
    if (!existing) {
      throw new NotFoundException('Plantilla no encontrada');
    }

    const active =
      dto.active !== undefined ? Boolean(dto.active) : existing.active;

    const row = await this.prisma.whatsapp_templates.update({
      where: { id },
      data: { active },
      select: {
        id: true,
        meta_id: true,
        name: true,
        language: true,
        category: true,
        status: true,
        rejection_reason: true,
        submitted_at: true,
        synced_at: true,
        active: true,
        whatsapp_waba_id: true,
        components_json: true,
        placeholder_aliases_json: true,
      },
    });

    return this.mapDetailRow(
      row,
      await this.loadUsage(area, row.name, row.placeholder_aliases_json),
    );
  }

  async sync(user: AuthUser): Promise<TemplateSyncResult> {
    const area = user.area;
    const targets = await this.resolveSyncTargets(area);
    if (!targets.length) {
      throw new BadRequestException(
        'Falta token o WABA de WhatsApp para esta área',
      );
    }

    let count = 0;
    for (const target of targets) {
      const templates = await fetchAllMessageTemplates(
        target.metaWabaId,
        target.token,
      );
      await this.upsertTemplatesForWaba(area, target.localWabaId, templates);
      count += templates.length;
    }

    await this.auditLog.write({
      event_type: AuditEvent.TEMPLATE_SYNC,
      message: `Sincronización de plantillas Meta (área ${area})`,
      actor: auditActor(user),
      meta: { area, count, wabas: targets.length },
    });

    return { count };
  }

  private async resolveFilterWabaId(
    area: AuthUser['area'],
    options: TemplateListOptions,
  ): Promise<number | null> {
    if (options.whatsappLineId) {
      const access = lineAccess();
      if (access && !access.lineIds.includes(options.whatsappLineId)) {
        throw new NotFoundException('Línea no encontrada');
      }
      const line = await this.prisma.whatsapp_lines.findFirst({
        where: {
          id: options.whatsappLineId,
          business_area: { slug: businessReadScope(area).canonicalArea },
        },
        select: { waba_id: true },
      });
      return line?.waba_id ?? null;
    }
    if (options.conversationId) {
      const conversation = await this.prisma.conversations.findFirst({
        where: visibleConversationWhere(area, options.conversationId),
        select: { whatsapp_line: { select: { waba_id: true } } },
      });
      if (!conversation) throw new NotFoundException('Conversación no encontrada');
      return conversation?.whatsapp_line?.waba_id ?? null;
    }
    return null;
  }

  /** Destino pedido por el usuario: solo cuentas con líneas que puede ver. */
  private async resolveRequestedTarget(
    area: AuthUser['area'],
    localWabaId?: number | null,
  ): Promise<TemplateTarget> {
    if (localWabaId == null) return this.resolveDefaultTarget(area);
    const accounts = await this.listAccounts(area);
    if (!accounts.some((account) => account.id === localWabaId)) {
      throw new NotFoundException('Cuenta de WhatsApp no encontrada');
    }
    return this.resolveTarget(area, localWabaId);
  }

  private async resolveTarget(
    area: AuthUser['area'],
    localWabaId: number,
  ): Promise<TemplateTarget> {
    const waba = await this.prisma.whatsapp_wabas.findUnique({
      where: { id: localWabaId },
      select: { meta_waba_id: true },
    });
    const canonical = businessReadScope(area).canonicalArea;
    const line = getConfiguredWhatsAppCatalogLines().find(
      (row) =>
        row.canonicalArea === canonical && row.wabaId === waba?.meta_waba_id,
    );
    if (waba && line) {
      return { metaWabaId: waba.meta_waba_id, token: line.token, localWabaId };
    }
    // Sin catálogo de líneas solo hay credenciales para la cuenta predeterminada.
    const fallback = await this.resolveDefaultTarget(area);
    if (fallback.localWabaId === localWabaId) return fallback;
    throw new BadRequestException(
      'La cuenta de WhatsApp de esta plantilla no tiene una línea activa con token. Revisa Administración > Líneas.',
    );
  }

  private async resolveDefaultTarget(
    area: AuthUser['area'],
  ): Promise<TemplateTarget> {
    const { token, phoneNumberId } = getWhatsAppCredentialsForArea(area);
    if (!token) {
      throw new BadRequestException('Falta token de WhatsApp para esta área');
    }
    const metaWabaId = await resolveWabaId(area, token, phoneNumberId);
    return {
      metaWabaId,
      token,
      localWabaId: await this.ensureLocalWabaId(metaWabaId),
    };
  }

  private async ensureLocalWabaId(metaWabaId: string): Promise<number> {
    const id = String(metaWabaId || '').trim();
    if (!id) {
      throw new BadRequestException('WABA de Meta no resuelta');
    }
    const existing = await this.prisma.whatsapp_wabas.findUnique({
      where: { meta_waba_id: id },
      select: { id: true },
    });
    if (existing) return existing.id;
    const created = await this.prisma.whatsapp_wabas.create({
      data: {
        meta_waba_id: id,
        label: `WABA ${id.slice(-6)}`,
        active: true,
      },
      select: { id: true },
    });
    return created.id;
  }

  private async resolveSyncTargets(
    area: AuthUser['area'],
  ): Promise<TemplateTarget[]> {
    const canonical = businessReadScope(area).canonicalArea;
    const byMeta = new Map<string, string>();
    for (const line of getConfiguredWhatsAppCatalogLines()) {
      if (line.canonicalArea !== canonical) continue;
      if (!line.token || !line.wabaId) continue;
      if (!byMeta.has(line.wabaId)) byMeta.set(line.wabaId, line.token);
    }
    if (!byMeta.size) {
      const { token, phoneNumberId } = getWhatsAppCredentialsForArea(area);
      if (!token) return [];
      const metaWabaId = await resolveWabaId(area, token, phoneNumberId);
      byMeta.set(metaWabaId, token);
    }
    const targets: TemplateTarget[] = [];
    for (const [metaWabaId, token] of byMeta) {
      targets.push({
        metaWabaId,
        token,
        localWabaId: await this.ensureLocalWabaId(metaWabaId),
      });
    }
    return targets;
  }

  private async upsertTemplatesForWaba(
    area: AuthUser['area'],
    localWabaId: number,
    templates: Awaited<ReturnType<typeof fetchAllMessageTemplates>>,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const keys: { name: string; language: string }[] = [];

      for (const t of templates) {
        const name = String(t.name || '').trim();
        const language = String(t.language || '').trim();
        if (!name || !language) continue;

        keys.push({ name, language });
        const category = String(t.category || '').trim() || null;
        const status = String(t.status || '').trim();
        const metaId = t.id != null ? String(t.id) : null;
        const components = Array.isArray(t.components) ? t.components : [];

        await tx.whatsapp_templates.upsert({
          where: {
            whatsapp_waba_id_name_language: {
              whatsapp_waba_id: localWabaId,
              name,
              language,
            },
          },
          create: {
            area,
            whatsapp_waba_id: localWabaId,
            meta_id: metaId,
            name,
            language,
            category,
            status,
            components_json: components as Prisma.InputJsonValue,
          },
          update: {
            meta_id: metaId,
            category,
            status,
            components_json: components as Prisma.InputJsonValue,
            rejection_reason:
              status.toUpperCase() === 'REJECTED' ? undefined : null,
            synced_at: new Date(),
          },
        });
      }

      if (keys.length === 0) {
        await tx.whatsapp_templates.deleteMany({
          where: { whatsapp_waba_id: localWabaId, area },
        });
      } else {
        await tx.whatsapp_templates.deleteMany({
          where: {
            whatsapp_waba_id: localWabaId,
            area,
            NOT: {
              OR: keys.map((k) => ({
                name: k.name,
                language: k.language,
              })),
            },
          },
        });
      }
    });
  }

  private async loadUsage(
    area: AuthUser['area'],
    templateName: string,
    placeholderAliasesJson: unknown,
  ): Promise<TemplateUsage> {
    const usageFilter = Prisma.sql`c.area = ${area} AND c.template_name = ${templateName}
      AND ${templateCampaignAccessSql()}`;
    const [massRows, [directSends]] = await Promise.all([
      this.prisma.$queryRaw<{
        id: number;
        status: string;
        segment: string;
        total_recipients: number;
        created_at: Date;
        scheduled_at: Date | null;
      }[]>(Prisma.sql`
        SELECT c.id, c.status, c.segment, c.total_recipients, c.created_at, c.scheduled_at
        FROM campaigns c
        WHERE ${usageFilter} AND c.send_mode <> 'direct'
        ORDER BY c.created_at DESC
        LIMIT 30
      `),
      this.prisma.$queryRaw<{ count: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS count FROM campaigns c
        WHERE ${usageFilter} AND c.send_mode = 'direct'
      `),
    ]);

    const aliases = parseStoredPlaceholderAliases(placeholderAliasesJson);
    const payloadToButtonIndex = new Map<string, number>();
    for (const entry of aliases.quickReplyPayloads) {
      const payload = String(entry.payload || '').trim();
      if (!payload) continue;
      if (!payloadToButtonIndex.has(payload)) {
        payloadToButtonIndex.set(payload, entry.index);
      }
    }
    const payloads = [...payloadToButtonIndex.keys()];

    const flowRows =
      payloads.length === 0
        ? []
        : await this.prisma.flows.findMany({
            where: {
              area,
              trigger_payload: { in: payloads },
            },
            select: {
              id: true,
              name: true,
              status: true,
              trigger_payload: true,
            },
            orderBy: { name: 'asc' },
          });

    return {
      mass_campaigns: massRows.map((c) => ({
        id: c.id,
        status: c.status,
        segment: c.segment,
        total_recipients: c.total_recipients,
        created_at: c.created_at.toISOString(),
        scheduled_at: toIso(c.scheduled_at),
      })),
      direct_sends_count: directSends?.count ?? 0,
      linked_flows: flowRows.map((f) => ({
        id: f.id,
        name: f.name,
        status: f.status,
        trigger_payload: f.trigger_payload,
        button_index: payloadToButtonIndex.get(f.trigger_payload) ?? null,
      })),
    };
  }

  private mapDetailRow(
    row: {
      id: number;
      meta_id: string | null;
      name: string;
      language: string;
      category: string | null;
      status: string;
      rejection_reason: string | null;
      submitted_at: Date | null;
      synced_at: Date;
      active: boolean;
      whatsapp_waba_id: number;
      components_json: unknown;
      placeholder_aliases_json: unknown;
    },
    usage: TemplateUsage,
  ): TemplateDetail {
    return {
      id: row.id,
      meta_id: row.meta_id,
      name: row.name,
      language: row.language,
      category: row.category,
      status: row.status,
      rejection_reason: row.rejection_reason,
      submitted_at: toIso(row.submitted_at),
      synced_at: row.synced_at.toISOString(),
      active: row.active,
      whatsapp_waba_id: row.whatsapp_waba_id,
      display: extractTemplateDisplayContent(row.components_json),
      can_edit: templateStatusAllowsEdit(row.status),
      builder: buildTemplateBuilderState(
        row.components_json,
        row.placeholder_aliases_json,
      ),
      usage,
    };
  }

  private async compileBuilder(
    builderRaw: Record<string, unknown>,
    resolveTarget: () => Promise<TemplateTarget>,
  ) {
    const builderPayload = normalizeBuilderPayload(builderRaw);
    return compileTemplateBuilderPayload(builderPayload, {
      resolveHeaderMediaHandle: async ({
        format,
        exampleMediaUrl,
        existingHandle,
      }) => {
        const keepHandle = String(existingHandle || '').trim();
        // Tras un Sync, Meta devuelve la URL del archivo, que no sirve como handle: se vuelve a subir.
        const url =
          String(exampleMediaUrl || '').trim() ||
          (/^https?:\/\//i.test(keepHandle) ? keepHandle : '');
        if (!url) {
          if (keepHandle) return keepHandle;
          throw new Error(
            'La cabecera media requiere una URL pública de ejemplo para revisión en Meta.',
          );
        }
        const media = await downloadTemplateMediaFromUrl(url);
        if (media.format !== String(format || '').trim().toUpperCase()) {
          throw new Error(
            `La URL de ejemplo no corresponde a una cabecera ${String(format || '').toUpperCase()}.`,
          );
        }
        const { token } = await resolveTarget();
        return uploadTemplateHeaderHandle({
          token,
          buffer: media.buffer,
          mimeType: media.mimeType,
          filename: media.filename,
        });
      },
    });
  }

  private async compileAndSubmitToMeta(
    target: TemplateTarget,
    builderRaw: Record<string, unknown>,
    meta: { name: string; language: string; category: string },
  ) {
    try {
      const { components, placeholderAliases } =
        await this.compileBuilder(builderRaw, async () => target);

      const apiData = await createMessageTemplateOnWaba({
        token: target.token,
        metaWabaId: target.metaWabaId,
        name: meta.name,
        language: meta.language,
        category: meta.category,
        components,
      });

      const metaId = apiData?.id != null ? String(apiData.id) : null;
      const status = String(apiData?.status || 'PENDING')
        .trim()
        .toUpperCase();

      return { components, placeholderAliases, status, metaId };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error creando plantilla';
      throw new BadRequestException(message);
    }
  }
}
