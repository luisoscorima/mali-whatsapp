import { Injectable, BadRequestException, ConflictException, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { businessReadScope } from '../config/areas';
import { educationWriteArea } from '../config/education-scope';
import {
  applyCategoryGrant,
  categoryOfProgram,
  programIdForCategory,
  programScopeWhere,
} from '../config/category-scope';
import {
  areaFamilyWhere,
  contactAreaPredicate,
  contactAccessWhere,
  conversationAccessWhere,
  conversationAreaPredicate,
  generalContactPredicate,
  segmentAccessContactWhere,
} from '../config/business-scope';
import { currentBusinessAccess, lineAccess } from '../business-model/business-access.context';
import {
  contactHasGrantedSegmentSql,
  filterSegmentsByAccess,
  hasSegmentIncludeAcl,
  segmentDefinitionAccessSql,
} from '../business-model/segment-access.util';
import { payloadWithStandardCurso } from '../leads/lead-curso.util';
import { assertNotMaliLine } from './mali-line.util';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../auth/auth.types';
import { parseStoredOptions } from '../attribute-definitions/attribute-definitions.types';
import {
  filterAttributesForDefinitions,
  getApplicableAttributeDefinitions,
  normalizeAttributesInput,
  validateRequiredAttributes,
} from './contacts-attributes.utils';
import {
  escapeForLikePattern,
  parseSegmentListFilter,
} from './contacts-filter.utils';
import {
  DEFAULT_PE_PREFIX,
  firstSegmentForLegacyColumn,
  validateContactIdentityInput,
} from './contacts-validation.utils';
import {
  MAX_CSV_ROWS,
  parseContactCsvBuffer,
  parseContactXlsxBuffer,
  splitRowsBySegmentCategory,
  type ImportContactRow,
  type ImportParseResult,
} from './contacts-import.utils';
import {
  buildContactsExportBuffer,
  categoryExportPrefix,
  contactsExportFilename,
  type ContactExportRow,
} from './contacts-export.util';
import type { UpsertContactDto } from './dto/upsert-contact.dto';
import type {
  ContactDetail,
  ContactsFilterOptions,
  ContactsImportJob,
  ContactsImportResult,
  ContactsListResult,
  ListContactsParams,
} from './contacts.types';
import {
  fetchContactSummary,
  type ContactSummary,
} from './contact-analytics.util';
import { AuditEvent } from '../audit/audit-events';
import { auditActor, phoneMetaTail } from '../audit/audit-actor.util';
import { AuditLogService } from '../audit/audit-log.service';
import {
  upsertContactAttributeAuthoritative,
  upsertLeadOwnedAttribute,
} from './contact-attribute.util';
import {
  exactOpenCycleWhere,
  isEducationAttentionArea,
} from '../leads/education-lead-context.util';
import { PersonResolverService } from '../people/person-resolver.service';

type ContactRow = {
  id: number;
  name: string;
  last_name: string;
  phone: string | null;
  whatsapp_user_id: string | null;
  wa_username: string | null;
  email: string | null;
  dni: string | null;
  opt_in: boolean;
  opt_in_email: boolean;
  active: boolean;
  created_at: Date;
  segment_slugs: string[];
  _total: number;
};

@Injectable()
export class ContactsService {
  private readonly logger = new Logger(ContactsService.name);
  /**
   * Última importación de cada usuario.
   * shortcut: vive en memoria y se pierde al reiniciar; pasar a BullMQ si hay más de un proceso de API.
   */
  private readonly importJobs = new Map<number, ContactsImportJob>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    @Optional() private readonly people?: PersonResolverService,
  ) {}

  async getFilterOptions(
    area: AuthUser['area'],
    categories: string[] | null = null,
  ): Promise<ContactsFilterOptions> {
    const [segments, attributeRows] = await Promise.all([
      this.prisma.segment_definitions.findMany({
        where: { area, active: true, show_in_filter: true, ...programScopeWhere(categories) },
        orderBy: [{ sort_order: 'asc' }, { slug: 'asc' }],
        select: {
          id: true,
          slug: true,
          label: true,
          color_key: true,
          program: { select: { slug: true } },
        },
      }),
      this.prisma.contact_attribute_definitions.findMany({
        where: { area, active: true, ...programScopeWhere(categories) },
        orderBy: [
          { segment_slug: { sort: 'asc', nulls: 'first' } },
          { sort_order: 'asc' },
          { slug: 'asc' },
        ],
        select: {
          id: true,
          segment_slug: true,
          slug: true,
          label: true,
          field_type: true,
          options: true,
          sort_order: true,
          required: true,
          program: { select: { slug: true } },
        },
      }),
    ]);

    const visibleSegments = filterSegmentsByAccess(segments);
    const seen = new Set<string>();
    const attribute_filters = attributeRows
      .map((row) => ({
        slug: row.slug,
        label: row.label,
        segment_slug: row.segment_slug,
        category: categoryOfProgram(row.program?.slug),
      }))
      .filter((row) => {
        const key = `${row.category}:${row.slug}:${row.segment_slug ?? ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

    return {
      segments: visibleSegments.map((row) => ({
        id: row.id,
        slug: row.slug,
        label: row.label,
        color_key: row.color_key,
        category: categoryOfProgram(row.program?.slug),
      })),
      attribute_filters,
      attribute_definitions: attributeRows.map((row) => ({
        id: row.id,
        segment_slug: row.segment_slug,
        slug: row.slug,
        label: row.label,
        field_type: row.field_type,
        options: parseStoredOptions(row.options),
        sort_order: row.sort_order,
        required: row.required,
        category: categoryOfProgram(row.program?.slug),
      })),
    };
  }

  private async getSegmentSlugSet(
    area: string,
    programId?: number | null,
  ): Promise<Set<string>> {
    const catalogArea = businessReadScope(area).canonicalArea;
    const rows = await this.prisma.segment_definitions.findMany({
      where: {
        area: catalogArea,
        ...(programId !== undefined ? { program_id: programId } : {}),
      },
      select: { id: true, slug: true },
    });
    return new Set(filterSegmentsByAccess(rows).map((row) => row.slug));
  }

  /** null = sin filtro. */
  private async resolveCategoryFilter(
    area: string,
    categories: string[] | null | undefined,
  ): Promise<{ includeGeneral: boolean; programIds: number[] } | null> {
    const granted = applyCategoryGrant(categories ?? null);
    if (!granted?.length) return null;
    if (granted.includes('__none__')) {
      return { includeGeneral: false, programIds: [-1] };
    }
    const includeGeneral = granted.includes('general');
    const slugs = granted.filter((slug) => slug !== 'general');
    if (!slugs.length) return { includeGeneral, programIds: [] };
    const canonical = businessReadScope(area).canonicalArea;
    const rows = await this.prisma.business_programs.findMany({
      where: {
        slug: { in: slugs },
        business_area: { slug: canonical },
      },
      select: { id: true },
    });
    return {
      includeGeneral,
      programIds: rows.map((row) => row.id),
    };
  }

  private contactCategoryMatchSql(
    filter: { includeGeneral: boolean; programIds: number[] },
  ): Prisma.Sql {
    const parts: Prisma.Sql[] = [];
    if (filter.includeGeneral) {
      parts.push(generalContactPredicate('c'));
    }
    if (filter.programIds.length) {
      const ids = Prisma.join(filter.programIds);
      parts.push(Prisma.sql`EXISTS (
        SELECT 1 FROM contact_segments cs_p
        WHERE cs_p.contact_id = c.id AND cs_p.program_id IN (${ids})
      )`);
      parts.push(Prisma.sql`EXISTS (
        SELECT 1 FROM contact_attributes ca_p
        WHERE ca_p.contact_id = c.id AND ca_p.program_id IN (${ids})
      )`);
      parts.push(Prisma.sql`EXISTS (
        SELECT 1 FROM contact_programs cp_p
        WHERE cp_p.contact_id = c.id AND cp_p.program_id IN (${ids})
      )`);
    }
    if (!parts.length) return Prisma.sql`FALSE`;
    return Prisma.sql`(${Prisma.join(parts, ' OR ')})`;
  }

  private async loadAttributeDefinitions(area: string, programId?: number | null) {
    const rows = await this.prisma.contact_attribute_definitions.findMany({
      where: {
        area,
        active: true,
        ...(programId !== undefined ? { program_id: programId } : {}),
      },
      orderBy: [
        { segment_slug: { sort: 'asc', nulls: 'first' } },
        { sort_order: 'asc' },
        { slug: 'asc' },
      ],
      select: {
        id: true,
        segment_slug: true,
        slug: true,
        label: true,
        field_type: true,
        options: true,
        sort_order: true,
        required: true,
        program: { select: { slug: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      segment_slug: row.segment_slug,
      slug: row.slug,
      label: row.label,
      field_type: row.field_type,
      options: parseStoredOptions(row.options),
      sort_order: row.sort_order,
      required: row.required,
      category: categoryOfProgram(row.program?.slug),
    }));
  }

  private async loadContactAttributes(
    contactId: number,
    programId: number | null = null,
    includeGeneral = false,
  ): Promise<Record<string, string>> {
    // Con programa: generales + del programa (el programa pisa claves repetidas).
    const rows = await this.prisma.contact_attributes.findMany({
      where: {
        contact_id: contactId,
        ...(includeGeneral && programId !== null && programId > 0
          ? { OR: [{ program_id: null }, { program_id: programId }] }
          : { program_id: programId }),
      },
      orderBy: { attr_key: 'asc' },
      select: { attr_key: true, attr_value: true, program_id: true },
    });
    const map: Record<string, string> = {};
    for (const row of rows) {
      if (row.program_id == null) map[row.attr_key] = row.attr_value;
    }
    for (const row of rows) {
      if (row.program_id != null) map[row.attr_key] = row.attr_value;
    }
    const contact = await this.prisma.contacts.findUnique({
      where: { id: contactId },
      select: { person_id: true, area: true },
    });
    if (contact && isEducationAttentionArea(contact.area)) {
      const cycle = await this.prisma.education_lead_cycles.findFirst({
        where: exactOpenCycleWhere({
          personId: contact.person_id,
          area: contact.area,
          programId,
        }),
        orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
      if (cycle) {
        const leadRows = await this.prisma.education_lead_attributes.findMany({
          where: { cycle_id: cycle.id },
          select: { attr_key: true, attr_value: true },
        });
        for (const row of leadRows) {
          map[row.attr_key] = row.attr_value;
        }
      }
    }
    return map;
  }

  private async loadContactSegmentSlugs(
    contactId: number,
    area?: string,
    programId?: number | null,
  ): Promise<string[]> {
    const rows = await this.prisma.contact_segments.findMany({
      where: {
        contact_id: contactId,
        ...(programId !== undefined ? { program_id: programId } : {}),
      },
      orderBy: { segment_slug: 'asc' },
      select: { segment_slug: true, program_id: true },
    });
    if (!area || (!segmentAccessContactWhere() && programId === undefined)) {
      return rows.map((row) => row.segment_slug);
    }
    const defs = await this.prisma.segment_definitions.findMany({
      where: {
        area,
        ...(programId !== undefined ? { program_id: programId } : {}),
      },
      select: { id: true, slug: true, program_id: true },
    });
    const allowed = new Set(
      filterSegmentsByAccess(defs).map((def) => `${def.program_id}:${def.slug}`),
    );
    return rows
      .filter((row) => allowed.has(`${row.program_id}:${row.segment_slug}`))
      .map((row) => row.segment_slug);
  }

  private async buildListWhereClause(
    area: string,
    params: ListContactsParams,
    slugSet: Set<string>,
  ): Promise<Prisma.Sql> {
    const segmentFilter = parseSegmentListFilter(params.segment, slugSet);
    const conditions: Prisma.Sql[] = [contactAreaPredicate('c', area)];

    const categoryFilter = await this.resolveCategoryFilter(
      area,
      params.categories,
    );
    if (categoryFilter) {
      conditions.push(this.contactCategoryMatchSql(categoryFilter));
    }

    const segmentClauses: Prisma.Sql[] = [];
    if (segmentFilter.slugs.length > 0) {
      segmentClauses.push(contactHasGrantedSegmentSql(Prisma.raw('c.id'), segmentFilter.slugs));
    }
    if (segmentFilter.includeNone) {
      segmentClauses.push(Prisma.sql`NOT EXISTS (
        SELECT 1 FROM contact_segments csn
        WHERE csn.contact_id = c.id
      )`);
    }
    if (segmentClauses.length > 0) {
      conditions.push(Prisma.sql`(${Prisma.join(segmentClauses, ' OR ')})`);
    }

    const searchQ = String(params.q ?? '').trim();
    const qDigits = searchQ.replace(/\D/g, '');
    if (searchQ) {
      const searchPat = `%${escapeForLikePattern(searchQ)}%`;
      const usernameSearchPat = `%${escapeForLikePattern(searchQ.replace(/^@/, ''))}%`;
      if (qDigits) {
        const digitsPat = `%${qDigits}%`;
        conditions.push(Prisma.sql`(
          COALESCE(c.name, '') ILIKE ${searchPat} ESCAPE '!'
          OR COALESCE(c.last_name, '') ILIKE ${searchPat} ESCAPE '!'
          OR COALESCE(c.phone, '') ILIKE ${searchPat} ESCAPE '!'
          OR COALESCE(c.email, '') ILIKE ${searchPat} ESCAPE '!'
          OR COALESCE(c.dni, '') ILIKE ${searchPat} ESCAPE '!'
          OR EXISTS (SELECT 1 FROM conversations conv WHERE ${conversationAreaPredicate('conv', area)} AND conv.contact_id = c.id AND COALESCE(conv.wa_username, '') ILIKE ${usernameSearchPat} ESCAPE '!')
          OR regexp_replace(COALESCE(c.phone, ''), '\\D', '', 'g') LIKE ${digitsPat}
        )`);
      } else {
        conditions.push(Prisma.sql`(
          COALESCE(c.name, '') ILIKE ${searchPat} ESCAPE '!'
          OR COALESCE(c.last_name, '') ILIKE ${searchPat} ESCAPE '!'
          OR COALESCE(c.phone, '') ILIKE ${searchPat} ESCAPE '!'
          OR COALESCE(c.email, '') ILIKE ${searchPat} ESCAPE '!'
          OR COALESCE(c.dni, '') ILIKE ${searchPat} ESCAPE '!'
          OR EXISTS (SELECT 1 FROM conversations conv WHERE ${conversationAreaPredicate('conv', area)} AND conv.contact_id = c.id AND COALESCE(conv.wa_username, '') ILIKE ${usernameSearchPat} ESCAPE '!')
        )`);
      }
    }

    const attrKey = String(params.attr_key ?? '').trim().toLowerCase();
    const attrValue = String(params.attr_value ?? '').trim();
    if (attrKey && attrValue) {
      const attrPat = `%${escapeForLikePattern(attrValue)}%`;
      conditions.push(Prisma.sql`EXISTS (
        SELECT 1 FROM contact_attributes ca
        WHERE ca.contact_id = c.id
          AND ca.attr_key = ${attrKey}
          AND ca.attr_value ILIKE ${attrPat} ESCAPE '!'
      )`);
    } else if (attrKey) {
      conditions.push(Prisma.sql`EXISTS (
        SELECT 1 FROM contact_attributes ca
        WHERE ca.contact_id = c.id
          AND ca.attr_key = ${attrKey}
          AND TRIM(COALESCE(ca.attr_value, '')) <> ''
      )`);
    }

    return Prisma.join(conditions, ' AND ');
  }

  async bulkAddSegment(
    user: AuthUser,
    segmentSlug: string,
    contactIds: number[],
    assignableOnly = false,
  ): Promise<{ updated: number }> {
    const area = user.area;
    const slug = String(segmentSlug || '').trim();
    const programId = await this.programIdFromCategory(area, undefined);
    const rows = await this.prisma.segment_definitions.findMany({
      where: {
        area,
        program_id: programId,
        ...(assignableOnly
          ? { active: true, assignable: true, assignment_group: { not: null } }
          : { slug }),
      },
      select: { id: true, slug: true, assignment_group: true },
    });
    const allowedRows = filterSegmentsByAccess(rows);
    if (!allowedRows.some((row) => row.slug === slug)) {
      throw new BadRequestException(assignableOnly ? 'Segmento no asignable' : 'Segmento invalido');
    }
    const assignableBySlug = new Map(
      allowedRows.map((row) => [
        row.slug,
        String(row.assignment_group ?? '').trim(),
      ]),
    );
    const targetGroup = assignableBySlug.get(slug) ?? '';

    const ids = [
      ...new Set(
        contactIds
          .map((x) => Number(x))
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    ];
    if (ids.length === 0) {
      throw new BadRequestException('Selecciona al menos un contacto');
    }

    let updated = 0;
    const pendingAudits: {
      contactId: number;
      change: { added: string[]; removed: string[]; next: string[] };
    }[] = [];
    await this.prisma.$transaction(async (tx) => {
      for (const cid of ids) {
        const own = await tx.contacts.findFirst({
          where: {
            id: cid,
            area,
            ...contactAccessWhere(),
          },
          select: { id: true },
        });
        if (!own) continue;

        const current = await tx.contact_segments.findMany({
          where: { contact_id: cid, area, program_id: programId },
          select: { segment_slug: true },
        });
        let nextSlugs = current.map((row) => row.segment_slug);

        if (assignableOnly && targetGroup) {
          nextSlugs = nextSlugs.filter((s) => {
            const g = assignableBySlug.get(s);
            return !(g && g === targetGroup && s !== slug);
          });
        }
        if (!nextSlugs.includes(slug)) {
          nextSlugs = [...nextSlugs, slug];
        }

        const change = await this.replaceContactSegments(
          tx,
          cid,
          area,
          nextSlugs,
          programId,
        );
        if (change.added.length || change.removed.length) {
          pendingAudits.push({ contactId: cid, change });
          updated += 1;
        }
      }
    });

    for (const item of pendingAudits) {
      await this.auditSegmentChange(user, item.contactId, area, item.change);
    }

    await this.auditLog.write({
      event_type: AuditEvent.CONTACT_BULK_SEGMENT,
      message: `Asignación masiva al segmento «${slug}» (${ids.length} contactos)`,
      actor: auditActor(user),
      meta: {
        segment_slug: slug,
        contact_count: updated,
        assignable_only: assignableOnly,
      },
    });

    return { updated };
  }

  async bulkSetAttribute(
    user: AuthUser,
    attrKey: string,
    attrValue: string,
    contactIds: number[],
  ): Promise<{ updated: number }> {
    const area = user.area;
    const normalized = normalizeAttributesInput({ [attrKey]: attrValue });
    const keys = Object.keys(normalized);
    if (keys.length !== 1) {
      throw new BadRequestException('Atributo invalido');
    }
    const key = keys[0];
    const value = normalized[key];
    if (key === 'dni') {
      throw new BadRequestException('No se puede asignar DNI de forma masiva');
    }

    const allDefs = await this.loadAttributeDefinitions(area);
    const defExists = allDefs.some((d) => d.slug === key);
    if (!defExists) {
      throw new BadRequestException('Atributo invalido');
    }

    const ids = [
      ...new Set(
        contactIds
          .map((x) => Number(x))
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    ];
    if (ids.length === 0) {
      throw new BadRequestException('Selecciona al menos un contacto');
    }

    let updated = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const cid of ids) {
        const own = await tx.contacts.findFirst({
          where: {
            id: cid,
            area,
            ...contactAccessWhere(),
          },
          select: { id: true },
        });
        if (!own) continue;

        const segmentRows = await tx.contact_segments.findMany({
          where: { contact_id: cid, area },
          select: { segment_slug: true },
        });
        const segmentSlugs = segmentRows.map((r) => r.segment_slug);
        const applicable = getApplicableAttributeDefinitions(
          allDefs,
          segmentSlugs,
        );
        if (!applicable.some((d) => d.slug === key)) continue;

        await this.upsertContactAttributes(tx, cid, { [key]: value });
        updated += 1;
      }
    });

    await this.auditLog.write({
      event_type: AuditEvent.CONTACT_BULK_ATTRIBUTE,
      message: `Asignación masiva del atributo «${key}» (${updated} contactos)`,
      actor: auditActor(user),
      meta: {
        attr_key: key,
        contact_count: updated,
      },
    });

    return { updated };
  }

  async setAssignableSegment(
    user: AuthUser,
    contactId: number,
    segmentSlug: string,
    category?: string | null,
  ): Promise<{ segment_slugs: string[] }> {
    const area = user.area;
    const slug = String(segmentSlug || '').trim();
    if (!slug) {
      throw new BadRequestException('Segmento invalido');
    }

    const segmentProgramId = await this.programIdFromCategory(area, category);
    const assignableRows = await this.prisma.segment_definitions.findMany({
      where: {
        area,
        active: true,
        assignable: true,
        assignment_group: { not: null },
        program_id: segmentProgramId,
      },
      select: { id: true, slug: true, assignment_group: true },
    });
    const assignableBySlug = new Map(
      filterSegmentsByAccess(assignableRows).map((row) => [
        row.slug,
        String(row.assignment_group ?? '').trim(),
      ]),
    );
    const targetGroup = assignableBySlug.get(slug);
    if (!targetGroup) {
      throw new BadRequestException('Segmento no asignable desde chat');
    }

    const contact = await this.prisma.contacts.findFirst({
      where: {
        id: contactId,
        area,
        ...contactAccessWhere(),
      },
      select: { id: true },
    });
    if (!contact) {
      throw new NotFoundException('Contacto no encontrado');
    }

    const currentSlugs = await this.loadContactSegmentSlugs(
      contactId,
      area,
      segmentProgramId,
    );
    const otherSlugs = currentSlugs.filter((s) => !assignableBySlug.has(s));
    const currentAssignable = currentSlugs.filter((s) =>
      assignableBySlug.has(s),
    );
    const nextAssignable = currentAssignable.includes(slug)
      ? currentAssignable.filter((s) => s !== slug)
      : [
          ...currentAssignable.filter(
            (s) => assignableBySlug.get(s) !== targetGroup,
          ),
          slug,
        ];
    const nextSlugs = [...otherSlugs, ...nextAssignable];

    let segmentChange: {
      added: string[];
      removed: string[];
      next: string[];
    } | null = null;
    await this.prisma.$transaction(async (tx) => {
      await this.assertVisibleContact(tx, area, contactId);
      await tx.contacts.update({
        where: { id: contactId },
        data: {
          segment: firstSegmentForLegacyColumn(nextSlugs),
          updated_at: new Date(),
        },
      });
      segmentChange = await this.replaceContactSegments(
        tx,
        contactId,
        area,
        nextSlugs,
        segmentProgramId,
      );
    });

    if (segmentChange) {
      await this.auditSegmentChange(user, contactId, area, segmentChange);
    }

    await this.auditLog.write({
      event_type: AuditEvent.CONTACT_UPDATED,
      message: `Segmento asignable en chat (contacto ${contactId})`,
      actor: auditActor(user),
      meta: {
        contact_id: contactId,
        segment_slug: slug,
        segments: nextSlugs,
        toggled_off: currentAssignable.includes(slug),
      },
    });

    return { segment_slugs: nextSlugs };
  }

  async exportFiltered(
    area: AuthUser['area'],
    params: ListContactsParams,
    includeAttributes = true,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const catalogArea = businessReadScope(area).canonicalArea;
    const segments = await this.prisma.segment_definitions.findMany({
      where: { area: catalogArea },
      select: { id: true, slug: true, program_id: true },
    });
    const slugSet = new Set(segments.map((row) => row.slug));
    const where = await this.buildListWhereClause(area, params, slugSet);
    const categoryFilter = await this.resolveCategoryFilter(
      area,
      params.categories,
    );
    const prefixCategories =
      !categoryFilter ||
      (categoryFilter.includeGeneral ? 1 : 0) + categoryFilter.programIds.length !==
        1;

    const baseRows = await this.prisma.$queryRaw<
      Array<{
        id: number;
        name: string;
        last_name: string;
        phone: string | null;
        wa_username: string | null;
        email: string | null;
        dni: string | null;
      }>
    >(Prisma.sql`
      SELECT
        c.id,
        c.name,
        c.last_name,
        c.phone,
        (SELECT conv.wa_username FROM conversations conv
         WHERE ${conversationAreaPredicate('conv', area)} AND conv.contact_id = c.id AND conv.wa_username IS NOT NULL
         ORDER BY conv.updated_at DESC LIMIT 1) AS wa_username,
        c.email,
        c.dni
      FROM contacts c
      WHERE ${where}
      ORDER BY COALESCE(NULLIF(c.name, ''), c.phone) ASC, c.id DESC
      LIMIT ${MAX_CSV_ROWS + 1}
    `);

    if (baseRows.length > MAX_CSV_ROWS) {
      throw new BadRequestException(
        `Demasiados contactos (${baseRows.length}). Máximo ${MAX_CSV_ROWS}; acota los filtros.`,
      );
    }

    const contactIds = baseRows.map((r) => r.id);
    const segWhere: Prisma.contact_segmentsWhereInput = {
      contact_id: { in: contactIds },
      area: catalogArea,
      ...(categoryFilter
        ? {
            OR: [
              ...(categoryFilter.includeGeneral ? [{ program_id: null }] : []),
              ...(categoryFilter.programIds.length
                ? [{ program_id: { in: categoryFilter.programIds } }]
                : []),
            ],
          }
        : {}),
    };
    const segRows = contactIds.length
      ? await this.prisma.contact_segments.findMany({
          where: segWhere,
          select: {
            contact_id: true,
            segment_slug: true,
            program_id: true,
            program: { select: { slug: true } },
          },
          orderBy: [{ contact_id: 'asc' }, { segment_slug: 'asc' }],
        })
      : [];

    const categoriesByContact = new Map<number, Set<string>>();
    const segmentsByContact = new Map<number, string[]>();
    const allowedSegments = segmentAccessContactWhere() && new Set(
      filterSegmentsByAccess(segments).map((segment) => `${segment.program_id}:${segment.slug}`),
    );
    for (const row of segRows) {
      if (allowedSegments && !allowedSegments.has(`${row.program_id}:${row.segment_slug}`)) continue;
      const cat = categoryOfProgram(row.program?.slug);
      if (!categoriesByContact.has(row.contact_id)) {
        categoriesByContact.set(row.contact_id, new Set());
      }
      categoriesByContact.get(row.contact_id)!.add(cat);
      const label = prefixCategories
        ? `${categoryExportPrefix(cat)}:${row.segment_slug}`
        : row.segment_slug;
      if (!segmentsByContact.has(row.contact_id)) {
        segmentsByContact.set(row.contact_id, []);
      }
      segmentsByContact.get(row.contact_id)!.push(label);
    }

    const attrMap = new Map<number, Record<string, string>>();
    if (includeAttributes && contactIds.length > 0) {
      const attrWhere: Prisma.contact_attributesWhereInput = {
        contact_id: { in: contactIds },
        ...(categoryFilter
          ? {
              OR: [
                ...(categoryFilter.includeGeneral ? [{ program_id: null }] : []),
                ...(categoryFilter.programIds.length
                  ? [{ program_id: { in: categoryFilter.programIds } }]
                  : []),
              ],
            }
          : {}),
      };
      const attrRows = await this.prisma.contact_attributes.findMany({
        where: attrWhere,
        orderBy: [{ contact_id: 'asc' }, { attr_key: 'asc' }],
        select: {
          contact_id: true,
          attr_key: true,
          attr_value: true,
          program: { select: { slug: true } },
        },
      });
      for (const row of attrRows) {
        const cat = categoryOfProgram(row.program?.slug);
        if (!categoriesByContact.has(row.contact_id)) {
          categoriesByContact.set(row.contact_id, new Set());
        }
        categoriesByContact.get(row.contact_id)!.add(cat);
        if (!attrMap.has(row.contact_id)) attrMap.set(row.contact_id, {});
        const key = prefixCategories
          ? `${cat}.${row.attr_key}`
          : row.attr_key;
        attrMap.get(row.contact_id)![key] = row.attr_value;
      }
    }

    const programRows = contactIds.length
      ? await this.prisma.contact_programs.findMany({
          where: {
            contact_id: { in: contactIds },
            ...(categoryFilter?.programIds.length
              ? { program_id: { in: categoryFilter.programIds } }
              : {}),
          },
          select: {
            contact_id: true,
            program: { select: { slug: true } },
          },
        })
      : [];
    for (const row of programRows) {
      const cat = categoryOfProgram(row.program?.slug);
      if (!categoriesByContact.has(row.contact_id)) {
        categoriesByContact.set(row.contact_id, new Set());
      }
      categoriesByContact.get(row.contact_id)!.add(cat);
    }

    const rows: ContactExportRow[] = baseRows.map((c) => {
      const cats = [...(categoriesByContact.get(c.id) ?? [])].sort();
      return {
        ...c,
        categories_label: cats.length ? cats.join(', ') : 'general',
        segment_labels: (segmentsByContact.get(c.id) ?? []).join(', '),
      };
    });

    const buffer = buildContactsExportBuffer(rows, attrMap, { includeAttributes });
    return { buffer, filename: contactsExportFilename() };
  }

  private async replaceContactSegments(
    tx: Prisma.TransactionClient,
    contactId: number,
    area: string,
    slugs: string[],
    programId: number | null = null,
  ): Promise<{
    program_id: number | null;
    previous: string[];
    next: string[];
    added: string[];
    removed: string[];
  }> {
    const prevRows = await tx.contact_segments.findMany({
      where: { contact_id: contactId, program_id: programId },
      select: { segment_slug: true },
    });
    const previous = [
      ...new Set(prevRows.map((r) => r.segment_slug)),
    ].sort();
    const requested = [...new Set(slugs.map((s) => String(s).trim()).filter(Boolean))];
    const candidates = [...new Set([...previous, ...requested])];
    const defs = candidates.length
      ? await tx.segment_definitions.findMany({
          where: { area, program_id: programId, slug: { in: candidates } },
          select: { id: true, slug: true },
        })
      : [];
    const allowed = new Set(filterSegmentsByAccess(defs).map((def) => def.slug));
    const restrictSegments = Boolean(segmentAccessContactWhere());
    const retained = restrictSegments ? previous.filter((slug) => !allowed.has(slug)) : [];
    if (restrictSegments && requested.some((slug) => !allowed.has(slug) && !retained.includes(slug))) {
      throw new BadRequestException('Segmento no autorizado para esta categoría');
    }
    const next = [...retained, ...requested.filter((slug) => allowed.has(slug))].sort();
    const prevSet = new Set(previous);
    const nextSet = new Set(next);
    const added = next.filter((s) => !prevSet.has(s));
    const removed = previous.filter((s) => !nextSet.has(s));

    if (removed.length) {
      await tx.contact_segments.deleteMany({
        where: { contact_id: contactId, program_id: programId, segment_slug: { in: removed } },
      });
    }
    if (added.length) {
      await tx.contact_segments.createMany({
        data: added.map((segment_slug) => ({
          contact_id: contactId,
          area,
          segment_slug,
          program_id: programId,
        })),
      });
    }
    return { previous, next, added, removed, program_id: programId };
  }

  private async programIdFromCategory(
    area: string,
    category: unknown,
  ): Promise<number | null> {
    const slug = String(category ?? '').trim().toLowerCase();
    const categoryGrant = applyCategoryGrant(null);
    if (!slug) {
      const access = currentBusinessAccess();
      const programs = [...new Set(
        access?.segmentInclude?.map((segment) => segment.programId) ?? [],
      )];
      if (programs.length === 1) {
        const [program] = programs;
        if (
          access?.mode !== 'restricted' ||
          (program == null ? categoryGrant?.includes('general') : access.programIds.includes(program))
        ) {
          return program;
        }
      }
    }
    const requested = slug || (categoryGrant?.length === 1 ? categoryGrant[0] : 'general');
    if (!applyCategoryGrant([requested])?.includes(requested)) {
      throw new BadRequestException('Categoría no autorizada');
    }
    if (requested === 'general') return null;
    const canonical = businessReadScope(area).canonicalArea;
    const id = await programIdForCategory(
      (programSlug) =>
        this.prisma.business_programs.findFirst({
          where: {
            slug: programSlug,
            business_area: { slug: canonical },
          },
          select: { id: true },
        }),
      requested,
    );
    if (!id) throw new BadRequestException('Categoría no válida');
    return id;
  }

  private async auditSegmentChange(
    user: AuthUser,
    contactId: number,
    area: string,
    change: { added: string[]; removed: string[]; next: string[]; program_id?: number | null },
    phone?: string | null,
  ): Promise<void> {
    if (!change.added.length && !change.removed.length) return;
    await this.auditLog.write({
      event_type: AuditEvent.CONTACT_SEGMENT_CHANGE,
      message: `Segmentos contacto ${contactId}: +${change.added.join(',') || '—'} / -${change.removed.join(',') || '—'}`,
      actor: auditActor(user),
      meta: {
        contact_id: contactId,
        added: change.added,
        removed: change.removed,
        segments: change.next,
        ...(change.program_id !== undefined ? { program_id: change.program_id } : {}),
        ...(phone ? { phone, phone_tail: phoneMetaTail(phone) } : {}),
      },
    });
  }

  private async upsertContactAttributes(
    tx: Prisma.TransactionClient,
    contactId: number,
    attributes: Record<string, string>,
    programId: number | null = null,
  ): Promise<void> {
    const keys = Object.keys(attributes);
    if (!keys.length) return;
    const contact = await tx.contacts.findUnique({
      where: { id: contactId },
      select: { area: true, person_id: true },
    });
    if (!contact) return;
    const defs = await tx.contact_attribute_definitions.findMany({
      where: {
        area: contact.area,
        slug: { in: keys },
        active: true,
      },
      select: {
        id: true, slug: true, owner_kind: true, shared_scope: true, area: true, program_id: true,
      },
    });
    const bySlug = new Map(defs.map((def) => [def.slug, def]));
    for (const [attr_key, attr_value] of Object.entries(attributes)) {
      const def = bySlug.get(attr_key);
      const kind = await upsertContactAttributeAuthoritative(
        tx,
        contactId,
        attr_key,
        attr_value,
        programId,
        def
          ? {
              slug: def.slug,
              owner_kind: def.owner_kind,
              shared_scope: def.shared_scope,
              area: def.area,
            }
          : null,
      );
      if (kind !== 'lead' || !def) continue;
      await upsertLeadOwnedAttribute(
        tx,
        contactId,
        attr_key,
        attr_value,
        programId,
        def.id,
      );
    }
  }

  private async ensureContactProgram(
    tx: Prisma.TransactionClient,
    contactId: number,
    programId: number | null,
    source: string,
  ): Promise<void> {
    if (!programId) return;
    await tx.contact_programs.upsert({
      where: {
        contact_id_program_id: {
          contact_id: contactId,
          program_id: programId,
        },
      },
      create: {
        contact_id: contactId,
        program_id: programId,
        source,
      },
      update: { last_seen_at: new Date() },
    });
  }

  private async mapContactDetail(
    area: string,
    row: {
      id: number;
      name: string;
      last_name: string;
      phone: string | null;
      whatsapp_user_id: string | null;
      email: string | null;
      dni: string | null;
      opt_in: boolean;
      opt_in_email: boolean;
      active: boolean;
      created_at: Date;
      lead_status_id: number | null;
      lead_status: { id: number; slug: string; label: string } | null;
    },
    segmentSlugs: string[],
    programId?: number | null,
    includeGeneral = false,
  ): Promise<ContactDetail> {
    const allDefs = await this.loadAttributeDefinitions(area, programId);
    const attributes = await this.loadContactAttributes(row.id, programId ?? null, includeGeneral);
    const originRows = await this.prisma.contact_origins.findMany({
      where: { contact_id: row.id, ...areaFamilyWhere(area) },
      orderBy: { last_seen_at: 'desc' },
      take: 20,
      select: {
        id: true,
        channel: true,
        external_id: true,
        source_key: true,
        source_label: true,
        payload: true,
        first_seen_at: true,
        last_seen_at: true,
      },
    });
    const linkedConversation = await this.prisma.conversations.findFirst({
      where: {
        ...areaFamilyWhere(area),
        contact_id: row.id,
        ...conversationAccessWhere(),
        wa_username: { not: null },
      },
      select: { wa_username: true },
      orderBy: { updated_at: 'desc' },
    });
    return {
      id: row.id,
      name: row.name,
      last_name: row.last_name,
      phone: row.phone,
      whatsapp_user_id: row.whatsapp_user_id,
      wa_username: linkedConversation?.wa_username ?? null,
      email: row.email,
      dni: row.dni,
      opt_in: row.opt_in,
      opt_in_email: row.opt_in_email,
      active: row.active,
      created_at: row.created_at.toISOString(),
      segment_slugs: segmentSlugs,
      lead_status_id: row.lead_status_id,
      lead_status: row.lead_status,
      attributes,
      attribute_definitions: getApplicableAttributeDefinitions(
        allDefs,
        segmentSlugs,
      ).filter((d) => d.slug !== 'dni'),
      origins: originRows.map((o) => ({
        id: o.id,
        channel: o.channel,
        external_id: o.external_id,
        source_key: o.source_key,
        source_label: o.source_label,
        payload: payloadWithStandardCurso(o.payload),
        first_seen_at: o.first_seen_at.toISOString(),
        last_seen_at: o.last_seen_at.toISOString(),
      })),
    };
  }

  async getById(
    area: AuthUser['area'],
    id: number,
    category?: string | null,
    includeGeneral = false,
  ): Promise<ContactDetail> {
    const row = await this.prisma.contacts.findFirst({
      where: { id, ...areaFamilyWhere(area), ...contactAccessWhere() },
      include: {
        lead_status: { select: { id: true, slug: true, label: true } },
      },
    });
    if (!row) {
      throw new NotFoundException('Contacto no encontrado');
    }
    const scoped = Boolean(category);
    const programId = scoped
      ? await this.programIdFromCategory(area, category)
      : undefined;
    const segmentSlugs = await this.loadContactSegmentSlugs(
      id,
      area,
      programId,
    );
    const detail = await this.mapContactDetail(area, row, segmentSlugs, programId, includeGeneral);
    if (!isEducationAttentionArea(area)) return detail;

    // Educación: estado del ciclo de la categoría, nunca el del contacto.
    if (programId === undefined || programId === -1) {
      return { ...detail, lead_status_id: null, lead_status: null };
    }
    const cycle = await this.prisma.education_lead_cycles.findFirst({
      where: exactOpenCycleWhere({
        personId: row.person_id,
        area,
        programId,
      }),
      orderBy: [{ started_at: 'desc' }, { id: 'desc' }],
      select: {
        lead_status_id: true,
        lead_status: { select: { id: true, slug: true, label: true } },
      },
    });
    return {
      ...detail,
      lead_status_id: cycle?.lead_status_id ?? null,
      lead_status: cycle?.lead_status ?? null,
    };
  }

  private async assertConversationIdentityCompatible(
    tx: Prisma.TransactionClient,
    area: string,
    phone: string | null,
    userId: string | null,
  ): Promise<void> {
    if (!phone || !userId) return;
    const conflict = await tx.conversations.findFirst({
      where: { area, OR: [
        { phone, whatsapp_user_id: { not: userId } },
        { whatsapp_user_id: userId, phone: { not: phone } },
      ] },
      select: { id: true },
    });
    if (conflict) {
      throw new ConflictException('El teléfono y la identidad de WhatsApp pertenecen a conversaciones distintas');
    }
  }

  private async assertVisibleContact(
    tx: Prisma.TransactionClient,
    area: string,
    contactId: number,
  ): Promise<void> {
    const access = contactAccessWhere();
    if (!Object.keys(access).length) return;
    const visible = await tx.contacts.findFirst({
      where: { id: contactId, ...areaFamilyWhere(area), ...access },
      select: { id: true },
    });
    if (!visible) throw new NotFoundException('Contacto no encontrado');
  }

  /**
   * Los segmentos son opcionales, salvo con ACL de segmentos incluidos: un
   * contacto sin un segmento permitido dejaría de ser visible para quien lo
   * guarda. En ese caso, si la categoría tiene un único segmento permitido, se
   * asigna por defecto; con varios, el usuario debe elegir.
   */
  private segmentRulesForSave<T extends UpsertContactDto>(
    dto: T,
    segmentSet: Set<string>,
  ): { dto: T; minSegments: number } {
    if (!hasSegmentIncludeAcl()) return { dto, minSegments: 0 };
    if (!dto.segments?.length && segmentSet.size === 1) {
      return { dto: { ...dto, segments: [...segmentSet] }, minSegments: 1 };
    }
    return { dto, minSegments: 1 };
  }

  private contactLinkLineWhere(): Prisma.conversationsWhereInput {
    const access = lineAccess();
    return access ? { whatsapp_line_id: { in: access.lineIds } } : {};
  }

  async create(user: AuthUser, input: UpsertContactDto): Promise<ContactDetail> {
    const area = educationWriteArea(user.area);
    const segmentProgramId = await this.programIdFromCategory(area, input.category);
    const segmentSet = await this.getSegmentSlugSet(
      area,
      segmentAccessContactWhere() ? segmentProgramId : undefined,
    );
    const { dto, minSegments } = this.segmentRulesForSave(input, segmentSet);
    const validation = validateContactIdentityInput(dto, segmentSet, { minSegments });
    if (!validation.ok) {
      throw new BadRequestException(validation.message);
    }
    await assertNotMaliLine(this.prisma, validation.value.phone);

    const allDefs = await this.loadAttributeDefinitions(area);
    const applicable = getApplicableAttributeDefinitions(
      allDefs,
      validation.value.segments,
    );
    const attrs = filterAttributesForDefinitions(
      normalizeAttributesInput(dto.attributes),
      applicable,
    );
    const requiredError = validateRequiredAttributes(attrs, applicable);
    if (requiredError) {
      throw new BadRequestException(requiredError);
    }

    const { name, last_name, phone, whatsapp_user_id, segments } = validation.value;
    const email = this.normalizeOptionalEmail(dto.email);
    const dni = this.normalizeOptionalDni(dto.dni);
    const opt_in_email =
      dto.opt_in_email !== undefined ? Boolean(dto.opt_in_email) : true;

    try {
      if (this.people) {
        const people = this.people;
        const created = await this.prisma.$transaction(async (tx) => {
          const resolved = await people.resolve(tx, {
            area,
            name,
            last_name,
            phone,
            whatsapp_user_id,
            email,
            dni,
            opt_in: true,
            opt_in_email,
          });
          if (!resolved.created) await this.assertVisibleContact(tx, area, resolved.contact_id);
          await this.assertConversationIdentityCompatible(tx, area, phone, whatsapp_user_id);
          const change = await this.replaceContactSegments(tx, resolved.contact_id, area, segments, segmentProgramId);
          await this.upsertContactAttributes(tx, resolved.contact_id, attrs, segmentProgramId);
          if (dni) await this.upsertContactAttributes(tx, resolved.contact_id, { dni }, segmentProgramId);
          await this.ensureContactProgram(tx, resolved.contact_id, segmentProgramId, 'contact');
          await tx.conversations.updateMany({
            where: { area, contact_id: null, ...this.contactLinkLineWhere(), OR: [
              ...(phone ? [{ phone }] : []),
              ...(whatsapp_user_id ? [{ whatsapp_user_id }] : []),
            ] },
            data: { contact_id: resolved.contact_id, updated_at: new Date() },
          });
          await this.assertVisibleContact(tx, area, resolved.contact_id);
          return { contactId: resolved.contact_id, change, resolved };
        });
        const { resolved } = created;
        await this.auditLog.write({
          event_type: resolved.created ? AuditEvent.CONTACT_CREATED : AuditEvent.CONTACT_UPDATED,
          message: resolved.created
            ? `Contacto creado (id ${created.contactId})`
            : `Ficha reutilizada (id ${created.contactId})`,
          actor: auditActor(user),
          meta: {
            contact_id: created.contactId,
            person_id: resolved.person_id,
            conflict: resolved.conflict,
            phone,
            phone_tail: phone ? phoneMetaTail(phone) : null,
            email,
            dni,
            segments: validation.value.segments,
          },
        });
        await this.auditSegmentChange(user, created.contactId, area, created.change, phone);
        const stored = await this.prisma.contacts.findFirst({
          where: { id: created.contactId },
          select: { area: true },
        });
        return this.getById(stored?.area ?? area, created.contactId);
      }
      const created = await this.prisma.$transaction(async (tx) => {
        await this.assertConversationIdentityCompatible(tx, area, phone, whatsapp_user_id);
        const contact = await tx.contacts.create({
          data: {
            name,
            last_name,
            phone,
            whatsapp_user_id,
            email,
            dni,
            segment: firstSegmentForLegacyColumn(segments),
            area,
            opt_in: true,
            opt_in_email,
            active: true,
          },
        });
        const change = await this.replaceContactSegments(
          tx,
          contact.id,
          area,
          segments,
          segmentProgramId,
        );
        await this.upsertContactAttributes(tx, contact.id, attrs, segmentProgramId);
        if (dni) {
          await this.upsertContactAttributes(tx, contact.id, { dni }, segmentProgramId);
        }
        await this.ensureContactProgram(tx, contact.id, segmentProgramId, 'contact');
        await tx.conversations.updateMany({
          where: { area, contact_id: null, ...this.contactLinkLineWhere(), OR: [
            ...(phone ? [{ phone }] : []),
            ...(whatsapp_user_id ? [{ whatsapp_user_id }] : []),
          ] },
          data: { contact_id: contact.id, updated_at: new Date() },
        });
        await this.assertVisibleContact(tx, area, contact.id);
        return { contactId: contact.id, change };
      });
      await this.auditLog.write({
        event_type: AuditEvent.CONTACT_CREATED,
        message: `Contacto creado (id ${created.contactId})`,
        actor: auditActor(user),
        meta: {
          contact_id: created.contactId,
          phone,
          phone_tail: phone ? phoneMetaTail(phone) : null,
          email,
          dni,
          segments: validation.value.segments,
        },
      });
      await this.auditSegmentChange(
        user,
        created.contactId,
        area,
        created.change,
        phone,
      );
      return this.getById(area, created.contactId);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Ya existe un contacto con ese teléfono o identidad de WhatsApp en esta área',
        );
      }
      throw error;
    }
  }

  async update(
    user: AuthUser,
    id: number,
    input: UpsertContactDto,
  ): Promise<ContactDetail> {
    const area = user.area;
    const current = await this.prisma.contacts.findFirst({
      where: { id, ...areaFamilyWhere(area), ...contactAccessWhere() },
    });
    if (!current) {
      throw new NotFoundException('Contacto no encontrado');
    }
    if (
      current.whatsapp_user_id &&
      input.whatsapp_user_id != null &&
      input.whatsapp_user_id !== current.whatsapp_user_id
    ) {
      throw new BadRequestException('La identidad de WhatsApp no se edita manualmente');
    }
    const segmentProgramId = await this.programIdFromCategory(area, input.category);
    const segmentSet = await this.getSegmentSlugSet(
      area,
      segmentAccessContactWhere() ? segmentProgramId : undefined,
    );
    const { dto, minSegments } = this.segmentRulesForSave(input, segmentSet);
    const validation = validateContactIdentityInput(
      {
        ...dto,
        phone: dto.phone ?? (dto.phone_local === undefined ? current.phone ?? undefined : undefined),
        whatsapp_user_id: dto.whatsapp_user_id ?? current.whatsapp_user_id ?? undefined,
      },
      segmentSet,
      { minSegments },
    );
    if (!validation.ok) {
      throw new BadRequestException(validation.message);
    }

    if (current.phone && validation.value.phone !== current.phone) {
      throw new BadRequestException(
        'El teléfono no se puede cambiar. Crea otro contacto para el número nuevo.',
      );
    }
    if (!current.phone) await assertNotMaliLine(this.prisma, validation.value.phone);

    const duplicate = validation.value.phone
      ? await this.prisma.contacts.findFirst({
          where: { area, phone: validation.value.phone, NOT: { id } },
          select: { id: true },
        })
      : null;
    if (duplicate) {
      throw new ConflictException(
        'Ya existe otro contacto con ese teléfono en esta área',
      );
    }
    if (validation.value.whatsapp_user_id) {
      const duplicateUserId = await this.prisma.contacts.findFirst({
        where: { area, whatsapp_user_id: validation.value.whatsapp_user_id, NOT: { id } },
        select: { id: true },
      });
      if (duplicateUserId) {
        throw new ConflictException('Esta identidad de WhatsApp ya pertenece a otro contacto');
      }
    }

    const applicable = getApplicableAttributeDefinitions(
      await this.loadAttributeDefinitions(area),
      validation.value.segments,
    );
    const attrs = filterAttributesForDefinitions(
      normalizeAttributesInput(dto.attributes),
      applicable,
    );
    const requiredError = validateRequiredAttributes(attrs, applicable);
    if (requiredError) {
      throw new BadRequestException(requiredError);
    }

    const { name, last_name, phone, whatsapp_user_id, segments } = validation.value;
    const email =
      dto.email !== undefined
        ? this.normalizeOptionalEmail(dto.email)
        : current.email;
    const dni =
      dto.dni !== undefined
        ? this.normalizeOptionalDni(dto.dni)
        : current.dni;
    const opt_in_email =
      dto.opt_in_email !== undefined
        ? Boolean(dto.opt_in_email)
        : current.opt_in_email;
    {
      const change = await this.prisma.$transaction(async (tx) => {
        await this.assertVisibleContact(tx, area, id);
        await this.assertConversationIdentityCompatible(tx, area, phone, whatsapp_user_id);
        await tx.contacts.update({
          where: { id },
          data: {
            name,
            last_name,
            phone,
            whatsapp_user_id,
            email,
            dni,
            opt_in_email,
            segment: firstSegmentForLegacyColumn(segments),
            active: true,
            updated_at: new Date(),
          },
        });
        const segmentChange = await this.replaceContactSegments(
          tx,
          id,
          area,
          segments,
          segmentProgramId,
        );
        await this.upsertContactAttributes(tx, id, attrs, segmentProgramId);
        if (dto.dni !== undefined) {
          await this.upsertContactAttributes(
            tx,
            id,
            { dni: dni ?? '' },
            segmentProgramId,
          );
        }
        await this.ensureContactProgram(tx, id, segmentProgramId, 'contact');
        await tx.conversations.updateMany({
          where: { area, ...this.contactLinkLineWhere(), AND: [
            { OR: [{ contact_id: null }, { contact_id: id }] },
            { OR: [
              ...(phone ? [{ phone }] : []),
              ...(whatsapp_user_id ? [{ whatsapp_user_id }] : []),
            ] },
          ] },
          data: { contact_id: id, updated_at: new Date() },
        });
        await this.assertVisibleContact(tx, area, id);
        return segmentChange;
      });
      await this.auditSegmentChange(user, id, area, change, phone);
      await this.auditLog.write({
        event_type: AuditEvent.CONTACT_UPDATED,
        message: `Contacto actualizado (id ${id})`,
        actor: auditActor(user),
        meta: {
          contact_id: id,
          phone,
          phone_tail: phone ? phoneMetaTail(phone) : null,
          email,
          dni,
          segments,
        },
      });
      return this.getById(area, id);
    }
  }

  async remove(user: AuthUser, id: number): Promise<void> {
    const area = user.area;
    const result = await this.prisma.contacts.deleteMany({
      where: { id, ...areaFamilyWhere(area), ...contactAccessWhere() },
    });
    if (result.count === 0) {
      throw new NotFoundException('Contacto no encontrado');
    }
    await this.auditLog.write({
      event_type: AuditEvent.CONTACT_DELETED,
      message: `Contacto eliminado (id ${id})`,
      actor: auditActor(user),
      meta: { contact_id: id },
    });
  }

  async reactivate(area: AuthUser['area'], id: number): Promise<ContactDetail> {
    await this.prisma.contacts.updateMany({
      where: { id, active: false, ...areaFamilyWhere(area), ...contactAccessWhere() },
      data: {
        active: true,
        updated_at: new Date(),
      },
    });
    return this.getById(area, id);
  }

  private defaultImportCategory(categories: string[] | null | undefined): string {
    const granted = applyCategoryGrant(categories ?? null);
    if (granted?.length === 1 && granted[0] !== '__none__') return granted[0];
    return 'general';
  }

  private async parseImportFile(
    area: string,
    buffer: Buffer,
    filename: string,
    categories: string[] | null,
  ): Promise<ImportParseResult> {
    const definitions = filterSegmentsByAccess(
      await this.prisma.segment_definitions.findMany({
        where: { area: businessReadScope(area).canonicalArea },
        select: { id: true, slug: true, program: { select: { slug: true } } },
      }),
    ).map((row) => ({
      slug: row.slug,
      category: categoryOfProgram(row.program?.slug),
    }));
    const segmentSet = new Set(definitions.map((row) => row.slug));
    const lower = String(filename ?? '').toLowerCase();
    const parsed = lower.endsWith('.xlsx')
      ? parseContactXlsxBuffer(buffer, segmentSet)
      : parseContactCsvBuffer(buffer, segmentSet);
    const fallbackCategory = this.defaultImportCategory(categories);
    for (const row of parsed.rows) {
      if (!row.category) row.category = fallbackCategory;
    }

    if (parsed.rows.length === 0 && parsed.errors.length === 0) {
      throw new BadRequestException('Archivo sin datos');
    }
    if (parsed.rows.length > MAX_CSV_ROWS) {
      throw new BadRequestException(
        `Demasiadas filas (${parsed.rows.length}). Máximo ${MAX_CSV_ROWS}`,
      );
    }

    const checked = splitRowsBySegmentCategory(parsed.rows, definitions);
    return {
      ...parsed,
      rows: checked.rows,
      errors: [...checked.errors, ...parsed.errors].sort((a, b) => a.line - b.line),
    };
  }

  async previewImport(
    area: string,
    buffer: Buffer,
    filename: string,
    categories: string[] | null = null,
  ): Promise<import('./contacts.types').ContactsImportPreview> {
    const parsed = await this.parseImportFile(area, buffer, filename, categories);

    const phones = parsed.rows.map((r) => r.phone);
    const existingContacts = await this.prisma.contacts.findMany({
      where: { area, phone: { in: phones }, ...contactAccessWhere() },
      select: { phone: true, email: true },
    });
    const existingByPhone = new Map(
      existingContacts.map((c) => [c.phone, c]),
    );

    const foreignRows = parsed.rows.filter((row) => !row.phone.startsWith(DEFAULT_PE_PREFIX));

    let willUpdate = 0;
    let willCreate = 0;
    let duplicateEmailsSkipped = 0;

    const allEmails = await this.prisma.contacts.findMany({
      where: {
        area,
        ...contactAccessWhere(),
        email: {
          in: parsed.rows
            .map((r) => r.email)
            .filter((e): e is string => !!e),
        },
      },
      select: { phone: true, email: true },
    });
    const emailOwnerPhone = new Map(
      allEmails.map((c) => [c.email, c.phone]),
    );

    for (const row of parsed.rows) {
      const existing = existingByPhone.get(row.phone);
      if (existing) {
        willUpdate++;
      } else {
        willCreate++;
      }
      if (
        row.email &&
        emailOwnerPhone.has(row.email) &&
        emailOwnerPhone.get(row.email) !== row.phone
      ) {
        duplicateEmailsSkipped++;
      }
    }

    return {
      ready_to_import: parsed.rows.length,
      will_update: willUpdate,
      will_create: willCreate,
      foreign_phones: foreignRows.length,
      foreign_phone_examples: foreignRows.slice(0, 3).map(({ line, phone }) => ({ line, phone })),
      duplicate_emails_skipped: duplicateEmailsSkipped,
      parse_errors: parsed.errors.length,
      error_samples: parsed.errors.slice(0, 10),
      duplicate_phones_in_file: parsed.duplicate_phones_in_file,
      duplicate_rows_in_file: parsed.duplicate_rows_in_file,
      duplicate_phone_examples: parsed.duplicate_phone_examples,
    };
  }

  getImportJob(userId: number): ContactsImportJob | null {
    return this.importJobs.get(userId) ?? null;
  }

  /** Revisa el archivo y deja el guardado corriendo: con miles de filas supera la espera del proxy. */
  async startImport(
    user: AuthUser,
    buffer: Buffer,
    filename: string,
    categories: string[] | null = null,
  ): Promise<ContactsImportJob> {
    const area = educationWriteArea(user.area);
    const parsed = await this.parseImportFile(area, buffer, filename, categories);

    // Sin await entre esta revisión y el registro: dos envíos a la vez no pasan los dos.
    if (this.importJobs.get(user.id)?.status === 'running') {
      throw new ConflictException('Ya tienes una importación en curso. Espera a que termine.');
    }
    const job: ContactsImportJob = {
      status: 'running',
      filename: String(filename ?? '').slice(0, 200),
      total: parsed.rows.length,
      processed: 0,
      result: null,
    };
    this.importJobs.set(user.id, job);
    void this.runImport(user, area, parsed, job).then(
      (result) => {
        job.result = result;
        job.status = 'done';
      },
      (error: unknown) => {
        this.logger.error(
          `Importación de contactos interrumpida en ${job.processed}/${job.total}`,
          error instanceof Error ? error.stack : String(error),
        );
        job.status = 'error';
      },
    );
    return job;
  }

  private async runImport(
    user: AuthUser,
    area: string,
    parsed: ImportParseResult,
    job: ContactsImportJob,
  ): Promise<ContactsImportResult> {
    const runtimeErrors = [...parsed.errors];
    let imported = 0;
    for (const row of parsed.rows) {
      try {
        await this.importSingleRow(user, area, row);
        imported += 1;
        job.processed += 1;
      } catch (error) {
        if (error instanceof NotFoundException || error instanceof BadRequestException) {
          runtimeErrors.push({ line: row.line, message: error.message });
          job.processed += 1;
          continue;
        }
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          runtimeErrors.push({
            line: row.line,
            message: `Conflicto de identidad/teléfono (${row.phone}): ya existe otra ficha en esta área`,
          });
          job.processed += 1;
          continue;
        }
        throw error;
      }
    }

    await this.auditLog.write({
      event_type: AuditEvent.CONTACT_IMPORT,
      message: `Importación de contactos: ${imported} filas guardadas`,
      actor: auditActor(user),
      meta: {
        rows_saved: imported,
        row_errors_in_file: runtimeErrors.length,
        duplicate_phones_in_file: parsed.duplicate_phones_in_file,
        duplicate_rows_in_file: parsed.duplicate_rows_in_file,
        duplicate_phone_examples: parsed.duplicate_phone_examples,
        filename: job.filename,
      },
    });

    return {
      imported,
      errors: runtimeErrors.length,
      error_samples: runtimeErrors.slice(0, 10),
      duplicate_phones_in_file: parsed.duplicate_phones_in_file,
      duplicate_rows_in_file: parsed.duplicate_rows_in_file,
      duplicate_phone_examples: parsed.duplicate_phone_examples,
    };
  }

  private async importSingleRow(
    user: AuthUser,
    area: string,
    row: ImportContactRow,
  ): Promise<void> {
    await assertNotMaliLine(this.prisma, row.phone);
    const programId = await this.programIdFromCategory(area, row.category || 'general');
    const allDefs = await this.loadAttributeDefinitions(area, programId);
    const applicable = getApplicableAttributeDefinitions(allDefs, row.segments);
    const attrs = filterAttributesForDefinitions(
      normalizeAttributesInput(row.attributes),
      applicable,
    );

    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.contacts.findFirst({
        where: { area, phone: row.phone },
      });
      if (existing) await this.assertVisibleContact(tx, area, existing.id);

      let safeEmail: string | null | undefined = row.email;
      if (safeEmail) {
        const emailOwner = await tx.contacts.findFirst({
          where: { area, email: safeEmail },
          select: { id: true },
        });
        if (emailOwner && emailOwner.id !== existing?.id) {
          safeEmail = undefined;
        }
      }

      const contact = existing
        ? await tx.contacts.update({
            where: { id: existing.id },
            data: {
              name: row.name,
              last_name: row.last_name,
              ...(safeEmail !== undefined ? { email: safeEmail } : {}),
              ...(row.dni !== undefined ? { dni: row.dni } : {}),
              segment: firstSegmentForLegacyColumn(row.segments),
              active: true,
              updated_at: new Date(),
            },
          })
        : await tx.contacts.create({
            data: {
              name: row.name,
              last_name: row.last_name,
              phone: row.phone,
              email: safeEmail ?? null,
              dni: row.dni ?? null,
              segment: firstSegmentForLegacyColumn(row.segments),
              area,
              opt_in: true,
              active: true,
            },
          });

      const change = await this.replaceContactSegments(
        tx,
        contact.id,
        area,
        row.segments,
        programId,
      );
      if (Object.keys(attrs).length > 0) {
        await this.upsertContactAttributes(tx, contact.id, attrs, programId);
      }
      if (row.dni) {
        await this.upsertContactAttributes(tx, contact.id, { dni: row.dni }, programId);
      }
      await this.ensureContactProgram(tx, contact.id, programId, 'import');
      await tx.conversations.updateMany({
        where: {
          area,
          phone: row.phone,
          ...this.contactLinkLineWhere(),
          OR: [{ contact_id: null }, { contact_id: contact.id }],
        },
        data: { contact_id: contact.id, updated_at: new Date() },
      });
      await this.assertVisibleContact(tx, area, contact.id);
      return { contactId: contact.id, change };
    });

    await this.auditSegmentChange(
      user,
      result.contactId,
      area,
      result.change,
      row.phone,
    );
  }

  async getSummary(
    area: AuthUser['area'],
    daysRaw?: string,
  ): Promise<ContactSummary> {
    const days = Number(daysRaw ?? 30) || 30;
    return fetchContactSummary(this.prisma, area, days);
  }

  async list(
    area: AuthUser['area'],
    params: ListContactsParams,
  ): Promise<ContactsListResult> {
    const page = Math.max(1, Number(params.page ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit ?? 50) || 50));
    const offset = (page - 1) * limit;

    const catalogArea = businessReadScope(area).canonicalArea;
    const segments = await this.prisma.segment_definitions.findMany({
      where: { area: catalogArea },
      select: { slug: true },
    });
    const slugSet = new Set(segments.map((row) => row.slug));
    const where = await this.buildListWhereClause(area, params, slugSet);

    const rows = await this.prisma.$queryRaw<ContactRow[]>(Prisma.sql`
      SELECT
        c.id,
        c.name,
        c.last_name,
        c.phone,
        c.whatsapp_user_id,
        (SELECT conv.wa_username FROM conversations conv
         WHERE ${conversationAreaPredicate('conv', area)} AND conv.contact_id = c.id AND conv.wa_username IS NOT NULL
         ORDER BY conv.updated_at DESC LIMIT 1) AS wa_username,
        c.email,
        c.dni,
        c.opt_in,
        c.opt_in_email,
        c.active,
        c.created_at,
        COALESCE((
          SELECT array_agg(cs.segment_slug ORDER BY sd.sort_order NULLS LAST, cs.segment_slug)
          FROM contact_segments cs
          JOIN segment_definitions sd ON sd.area = cs.area AND sd.slug = cs.segment_slug AND sd.program_id IS NOT DISTINCT FROM cs.program_id
          WHERE cs.contact_id = c.id
            AND ${segmentDefinitionAccessSql('sd')}
        ), ARRAY[]::varchar[]) AS segment_slugs,
        COUNT(*) OVER()::int AS _total
      FROM contacts c
      WHERE ${where}
      ORDER BY c.id DESC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const total = rows[0]?._total ?? 0;
    const pages = total > 0 ? Math.ceil(total / limit) : 0;

    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        last_name: row.last_name,
        phone: row.phone,
        whatsapp_user_id: row.whatsapp_user_id,
        wa_username: row.wa_username,
        email: row.email,
        dni: row.dni,
        opt_in: row.opt_in,
        opt_in_email: row.opt_in_email,
        active: row.active,
        created_at: row.created_at.toISOString(),
        segment_slugs: row.segment_slugs ?? [],
      })),
      total,
      page,
      limit,
      pages,
    };
  }

  private normalizeOptionalEmail(value: unknown): string | null {
    const email = String(value ?? '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, '')
      .trim()
      .replace(/^["']+|["']+$/g, '')
      .toLowerCase();
    if (!email) return null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('Email inválido');
    }
    return email;
  }

  private normalizeOptionalDni(value: unknown): string | null {
    const dni = String(value ?? '')
      .trim()
      .replace(/\s+/g, '');
    if (!dni) return null;
    return dni.slice(0, 32);
  }
}
