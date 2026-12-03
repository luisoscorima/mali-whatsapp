import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditEvent } from '../audit/audit-events';
import { auditActor } from '../audit/audit-actor.util';
import { AuditLogService } from '../audit/audit-log.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../auth/auth.types';
import { businessReadScope } from '../config/areas';
import {
  filterSegmentsByAccess,
  segmentDefinitionAccessSql,
} from '../business-model/segment-access.util';
import { contactAccessPredicate } from '../config/business-scope';
import {
  programIdForCategory,
  programScopeWhere,
} from '../config/category-scope';
import type { CreateSegmentDto, UpdateSegmentDto } from './dto/segment.dto';
import {
  buildContactsExportBuffer,
  type ContactExportRow,
  segmentContactsExportFilename,
} from '../contacts/contacts-export.util';
import { MAX_CSV_ROWS } from '../contacts/contacts-import.utils';
import {
  normalizeSegmentColorKey,
  normalizeAssignmentGroup,
  ASSIGNMENT_GROUP_REGEX,
  SEGMENT_SLUG_REGEX,
  SEGMENT_SELECT,
  mapSegmentRow,
  type SegmentDefinition,
  type SegmentDetail,
  type SegmentMember,
} from './segments.types';
import { parseMonthKey } from '../shared/month-filter.util';
import {
  fetchSegmentSummary,
  type SegmentSummary,
} from './segment-analytics.util';

function firstSegmentForLegacyColumn(segments: string[]): string | null {
  if (!segments.length) return null;
  return [...segments].sort()[0] ?? null;
}

function resolveAssignmentGroup(
  assignable: boolean,
  raw: unknown,
): string | null {
  if (!assignable) return null;
  const group = normalizeAssignmentGroup(raw);
  if (!group) {
    throw new BadRequestException(
      'Grupo de asignación obligatorio si es asignable desde chat',
    );
  }
  if (!ASSIGNMENT_GROUP_REGEX.test(group)) {
    throw new BadRequestException(
      'Grupo inválido (minúsculas, números y guion bajo, máx. 20)',
    );
  }
  return group;
}

@Injectable()
export class SegmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  async list(
    area: AuthUser['area'],
    month?: string,
    categories: string[] | null = null,
  ): Promise<SegmentDefinition[]> {
    const range = parseMonthKey(month);
    const rows = await this.prisma.segment_definitions.findMany({
      where: {
        area,
        ...programScopeWhere(categories),
        ...(range
          ? { created_at: { gte: range.start, lt: range.end } }
          : {}),
      },
      orderBy: [{ sort_order: 'asc' }, { slug: 'asc' }],
      select: SEGMENT_SELECT,
    });
    return filterSegmentsByAccess(rows).map(mapSegmentRow);
  }

  async getSummary(
    area: AuthUser['area'],
    daysRaw?: string,
    categories: string[] | null = null,
  ): Promise<SegmentSummary> {
    const days = Number(daysRaw ?? 30) || 30;
    return fetchSegmentSummary(this.prisma, area, days, categories);
  }

  async listForFilters(area: AuthUser['area']): Promise<SegmentDefinition[]> {
    const rows = await this.prisma.segment_definitions.findMany({
      where: { area, active: true, show_in_filter: true, ...programScopeWhere(null) },
      orderBy: [{ sort_order: 'asc' }, { slug: 'asc' }],
      select: SEGMENT_SELECT,
    });
    return filterSegmentsByAccess(rows.map(mapSegmentRow));
  }

  async listAssignable(area: AuthUser['area']): Promise<SegmentDefinition[]> {
    const rows = await this.prisma.segment_definitions.findMany({
      where: {
        area,
        active: true,
        assignable: true,
        assignment_group: { not: null },
        ...programScopeWhere(null),
      },
      orderBy: [{ sort_order: 'asc' }, { slug: 'asc' }],
      select: SEGMENT_SELECT,
    });
    return filterSegmentsByAccess(rows.map(mapSegmentRow));
  }

  async listActiveForAudience(
    area: AuthUser['area'],
    categories: string[] | null = null,
  ): Promise<SegmentDefinition[]> {
    const rows = await this.prisma.segment_definitions.findMany({
      where: { area, active: true, ...programScopeWhere(categories) },
      orderBy: [{ sort_order: 'asc' }, { slug: 'asc' }],
      select: SEGMENT_SELECT,
    });
    return filterSegmentsByAccess(rows.map(mapSegmentRow));
  }

  async reorder(area: AuthUser['area'], orderedIds: number[]): Promise<void> {
    const ids = [...new Set(orderedIds.map((id) => Number(id)).filter((id) => id > 0))];
    if (!ids.length) {
      throw new BadRequestException('Lista de ids inválida');
    }
    const existing = await this.prisma.segment_definitions.findMany({
      where: { area, id: { in: ids }, ...programScopeWhere(null) },
      select: { id: true },
    });
    if (filterSegmentsByAccess(existing).length !== ids.length) {
      throw new BadRequestException('Hay segmentos que no están disponibles');
    }
    await this.prisma.$transaction(
      ids.map((id, index) =>
        this.prisma.segment_definitions.update({
          where: { id },
          data: { sort_order: index, updated_at: new Date() },
        }),
      ),
    );
  }

  async getById(area: AuthUser['area'], id: number): Promise<SegmentDefinition> {
    const { program_id, ...row } = await this.requireAccessibleSegment(area, id);
    return mapSegmentRow(row);
  }

  private async requireAccessibleSegment(area: AuthUser['area'], id: number) {
    const row = await this.prisma.segment_definitions.findFirst({
      where: { id, area, ...programScopeWhere(null) },
      select: { ...SEGMENT_SELECT, program_id: true },
    });
    if (!row || !filterSegmentsByAccess([row]).length) {
      throw new NotFoundException('Segmento no encontrado');
    }
    return row;
  }

  async getDetail(area: AuthUser['area'], id: number): Promise<SegmentDetail> {
    const { program_id, ...row } = await this.requireAccessibleSegment(area, id);
    const members = await this.loadMembers(area, row.slug, program_id);
    return { segment: mapSegmentRow(row), members };
  }

  private async loadMembers(
    area: string,
    segmentSlug: string,
    programId: number | null,
  ): Promise<SegmentMember[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: number;
        name: string;
        last_name: string;
        phone: string;
        segment_slugs: string[];
        total_slugs: number;
      }>
    >(Prisma.sql`
      SELECT
        c.id,
        c.name,
        c.last_name,
        c.phone,
        COALESCE((
          SELECT array_agg(cs.segment_slug ORDER BY sd.sort_order NULLS LAST, cs.segment_slug)
          FROM contact_segments cs
          JOIN segment_definitions sd ON sd.area = cs.area AND sd.slug = cs.segment_slug AND sd.program_id IS NOT DISTINCT FROM cs.program_id
          WHERE cs.contact_id = c.id
            AND cs.program_id IS NOT DISTINCT FROM ${programId}
            AND ${segmentDefinitionAccessSql('sd')}
        ), ARRAY[]::varchar[]) AS segment_slugs,
        (
          SELECT COUNT(*)::int
          FROM contact_segments cs_all
          WHERE cs_all.contact_id = c.id AND cs_all.area = c.area
        ) AS total_slugs
      FROM contacts c
      WHERE c.area = ${area}
        AND ${contactAccessPredicate('c')}
        AND EXISTS (
          SELECT 1
          FROM contact_segments csf
          WHERE csf.contact_id = c.id
            AND csf.area = c.area
            AND csf.segment_slug = ${segmentSlug}
            AND csf.program_id IS NOT DISTINCT FROM ${programId}
        )
      ORDER BY COALESCE(NULLIF(c.name, ''), c.phone) ASC, c.id DESC
      LIMIT 400
    `);

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      last_name: row.last_name,
      phone: row.phone,
      segment_slugs: row.segment_slugs ?? [],
      can_remove: (row.total_slugs ?? 0) > 1,
    }));
  }

  async create(user: AuthUser, dto: CreateSegmentDto) {
    const area = user.area;
    const slug = String(dto.slug).trim();
    const label = String(dto.label).trim().slice(0, 120);
    const sortOrder = Number(dto.sort_order ?? 0) || 0;
    const colorKey = normalizeSegmentColorKey(dto.color_key);
    const active = dto.active !== false;
    const showInFilter = dto.show_in_filter !== false;
    const assignable = dto.assignable === true;
    const assignmentGroup = resolveAssignmentGroup(
      assignable,
      dto.assignment_group,
    );

    if (!SEGMENT_SLUG_REGEX.test(slug)) {
      throw new BadRequestException(
        'Slug inválido (minúsculas, números y guion bajo, máx. 50)',
      );
    }
    if (!label) {
      throw new BadRequestException('Etiqueta inválida');
    }

    const programId = await programIdForCategory(
      (programSlug) =>
        this.prisma.business_programs.findFirst({
          where: {
            slug: programSlug,
            business_area: { slug: businessReadScope(area).canonicalArea },
          },
          select: { id: true },
        }),
      dto.category,
    );

    try {
      const row = await this.prisma.segment_definitions.create({
        data: {
          area,
          slug,
          program_id: programId,
          label,
          sort_order: sortOrder,
          color_key: colorKey,
          active,
          show_in_filter: showInFilter,
          assignable,
          assignment_group: assignmentGroup,
        },
        select: SEGMENT_SELECT,
      });
      await this.auditLog.write({
        event_type: AuditEvent.SEGMENT_CREATED,
        message: `Segmento creado: ${slug} (${area})`,
        actor: auditActor(user),
        meta: {
          slug,
          label,
          sort_order: sortOrder,
          color_key: colorKey,
          active,
          show_in_filter: showInFilter,
          assignable,
          assignment_group: assignmentGroup,
        },
      });
      return mapSegmentRow(row);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ese slug ya existe en el área');
      }
      throw error;
    }
  }

  async update(user: AuthUser, id: number, dto: UpdateSegmentDto) {
    const area = user.area;
    const existing = await this.requireAccessibleSegment(area, id);
    const newSlug = String(dto.slug).trim();
    const label = String(dto.label).trim().slice(0, 120);
    const sortOrder = Number(dto.sort_order ?? 0) || 0;
    const colorKey = normalizeSegmentColorKey(dto.color_key);
    const active = dto.active !== undefined ? Boolean(dto.active) : existing.active;
    const showInFilter =
      dto.show_in_filter !== undefined
        ? Boolean(dto.show_in_filter)
        : existing.show_in_filter;
    const assignable =
      dto.assignable !== undefined ? Boolean(dto.assignable) : existing.assignable;
    const assignmentGroup = resolveAssignmentGroup(
      assignable,
      dto.assignment_group !== undefined
        ? dto.assignment_group
        : existing.assignment_group,
    );

    if (!label) {
      throw new BadRequestException('Etiqueta inválida');
    }
    if (!SEGMENT_SLUG_REGEX.test(newSlug)) {
      throw new BadRequestException(
        'Slug inválido (minúsculas, números y guion bajo, máx. 50)',
      );
    }

    if (newSlug === existing.slug) {
      const row = await this.prisma.segment_definitions.update({
        where: { id },
        data: {
          label,
          sort_order: sortOrder,
          color_key: colorKey,
          active,
          show_in_filter: showInFilter,
          assignable,
          assignment_group: assignmentGroup,
          updated_at: new Date(),
        },
        select: SEGMENT_SELECT,
      });
      await this.auditLog.write({
        event_type: AuditEvent.SEGMENT_UPDATED,
        message: `Segmento actualizado: ${existing.slug} (id ${id})`,
        actor: auditActor(user),
        meta: {
          segment_id: id,
          slug: existing.slug,
          label,
          sort_order: sortOrder,
          color_key: colorKey,
          active,
          show_in_filter: showInFilter,
          assignable,
          assignment_group: assignmentGroup,
          slug_changed: false,
        },
      });
      return mapSegmentRow(row);
    }

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.segment_definitions.update({
          where: { id },
          data: {
            slug: newSlug,
            label,
            sort_order: sortOrder,
            color_key: colorKey,
            active,
            show_in_filter: showInFilter,
            assignable,
            assignment_group: assignmentGroup,
            updated_at: new Date(),
          },
          select: SEGMENT_SELECT,
        });

        const membership = {
          area,
          segment_slug: existing.slug,
          program_id: existing.program_id,
        };
        await tx.contacts.updateMany({
          where: { area, segment: existing.slug, contact_segments: { some: membership } },
          data: { segment: newSlug, updated_at: new Date() },
        });
        await tx.contact_segments.updateMany({
          where: membership,
          data: { segment_slug: newSlug },
        });
        const sharedSlug = await tx.segment_definitions.count({
          where: { area, slug: existing.slug },
        });
        if (!sharedSlug) {
          await tx.campaigns.updateMany({
            where: { area, segment: existing.slug },
            data: { segment: newSlug },
          });
        }

        return updated;
      });
      await this.auditLog.write({
        event_type: AuditEvent.SEGMENT_UPDATED,
        message: `Segmento renombrado: ${existing.slug} → ${newSlug} (id ${id})`,
        actor: auditActor(user),
        meta: {
          segment_id: id,
          old_slug: existing.slug,
          new_slug: newSlug,
          label,
          sort_order: sortOrder,
          color_key: colorKey,
          active,
          show_in_filter: showInFilter,
          assignable,
          assignment_group: assignmentGroup,
          slug_changed: true,
        },
      });
      return mapSegmentRow(row);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ese slug ya existe en el área');
      }
      throw error;
    }
  }

  async remove(user: AuthUser, id: number): Promise<void> {
    const area = user.area;
    const existing = await this.requireAccessibleSegment(area, id);
    try {
      await this.prisma.$transaction([
        this.prisma.contact_segments.deleteMany({
          where: { area, segment_slug: existing.slug, program_id: existing.program_id },
        }),
        this.prisma.segment_definitions.delete({ where: { id } }),
      ]);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        throw new ConflictException(
          'Retira el segmento de los permisos de usuario antes de eliminarlo',
        );
      }
      throw error;
    }
    await this.auditLog.write({
      event_type: AuditEvent.SEGMENT_DELETED,
      message: `Segmento eliminado: ${existing.slug} (${area})`,
      actor: auditActor(user),
      meta: { segment_id: id, slug: existing.slug },
    });
  }

  async removeMember(
    area: AuthUser['area'],
    segmentId: number,
    contactId: number,
  ): Promise<SegmentDetail> {
    const segmentRow = await this.requireAccessibleSegment(area, segmentId);

    const membership = await this.prisma.$queryRaw<
      Array<{ total_slugs: number }>
    >(Prisma.sql`
      SELECT
        (
          SELECT COUNT(*)::int
          FROM contact_segments cs_all
          WHERE cs_all.contact_id = c.id AND cs_all.area = c.area
        ) AS total_slugs
      FROM contacts c
      WHERE c.id = ${contactId}
        AND c.area = ${area}
        AND ${contactAccessPredicate('c')}
        AND EXISTS (
          SELECT 1
          FROM contact_segments csf
          WHERE csf.contact_id = c.id
            AND csf.area = c.area
            AND csf.segment_slug = ${segmentRow.slug}
            AND csf.program_id IS NOT DISTINCT FROM ${segmentRow.program_id}
        )
    `);

    const row = membership[0];
    if (!row) {
      throw new NotFoundException('Ese contacto ya no pertenece a este segmento');
    }

    if (row.total_slugs <= 1) {
      throw new BadRequestException(
        'El contacto debe conservar al menos un segmento',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.contact_segments.deleteMany({
        where: {
          contact_id: contactId,
          area,
          segment_slug: segmentRow.slug,
          program_id: segmentRow.program_id,
        },
      });
      const remaining = await tx.contact_segments.findMany({
        where: { contact_id: contactId, area },
        select: { segment_slug: true },
        orderBy: { segment_slug: 'asc' },
      });
      await tx.contacts.update({
        where: { id: contactId },
        data: {
          segment: firstSegmentForLegacyColumn(
            remaining.map((item) => item.segment_slug),
          ),
          updated_at: new Date(),
        },
      });
    });

    return this.getDetail(area, segmentId);
  }

  async exportMembers(
    area: AuthUser['area'],
    id: number,
    includeAttributes = true,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { program_id, ...segmentRow } = await this.requireAccessibleSegment(area, id);
    const segment = mapSegmentRow(segmentRow);

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: number;
        name: string;
        last_name: string;
        phone: string | null;
        email: string | null;
        dni: string | null;
        segment_labels: string;
      }>
    >(Prisma.sql`
      SELECT
        c.id,
        c.name,
        c.last_name,
        c.phone,
        c.email,
        c.dni,
        COALESCE((
          SELECT string_agg(sd.label, ', ' ORDER BY sd.sort_order NULLS LAST, sd.label)
          FROM contact_segments cs
          JOIN segment_definitions sd ON sd.area = cs.area AND sd.slug = cs.segment_slug AND sd.program_id IS NOT DISTINCT FROM cs.program_id
          WHERE cs.contact_id = c.id AND cs.area = ${area}
            AND cs.program_id IS NOT DISTINCT FROM ${program_id}
            AND ${segmentDefinitionAccessSql('sd')}
        ), '') AS segment_labels
      FROM contacts c
      WHERE c.area = ${area}
        AND ${contactAccessPredicate('c')}
        AND EXISTS (
          SELECT 1
          FROM contact_segments csf
          WHERE csf.contact_id = c.id
            AND csf.area = c.area
            AND csf.segment_slug = ${segmentRow.slug}
            AND csf.program_id IS NOT DISTINCT FROM ${program_id}
        )
      ORDER BY COALESCE(NULLIF(c.name, ''), c.phone) ASC, c.id DESC
      LIMIT ${MAX_CSV_ROWS + 1}
    `);

    if (rows.length > MAX_CSV_ROWS) {
      throw new BadRequestException(
        `Demasiados contactos (${rows.length}). Máximo ${MAX_CSV_ROWS}; contacta al administrador.`,
      );
    }

    const contactIds = rows.map((r) => r.id);
    const attrMap = new Map<number, Record<string, string>>();
    if (includeAttributes && contactIds.length > 0) {
      const attrRows = await this.prisma.contact_attributes.findMany({
        where: {
          contact_id: { in: contactIds },
          program_id,
        },
        orderBy: [{ contact_id: 'asc' }, { attr_key: 'asc' }],
        select: { contact_id: true, attr_key: true, attr_value: true },
      });
      for (const row of attrRows) {
        if (!attrMap.has(row.contact_id)) attrMap.set(row.contact_id, {});
        attrMap.get(row.contact_id)![row.attr_key] = row.attr_value;
      }
    }

    const exportRows: ContactExportRow[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      last_name: row.last_name,
      phone: row.phone,
      wa_username: null,
      email: row.email,
      dni: row.dni,
      categories_label: segment.category,
      segment_labels: row.segment_labels,
    }));

    const buffer = buildContactsExportBuffer(exportRows, attrMap, {
      includeAttributes,
    });
    return {
      buffer,
      filename: segmentContactsExportFilename(segment.slug),
    };
  }
}
