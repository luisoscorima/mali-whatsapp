import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AREA_LABELS,
  canonicalBusinessAreas,
} from '../config/areas';
import {
  deleteDonorContact,
  moveDonorOntoKeep,
} from '../contacts/move-donor-contact.util';
import { PrismaService } from '../prisma/prisma.service';
import { advisorLabelSql } from '../users/advisor-label.util';

const AREA_ORDER = ['ti', 'pam', 'patronato', 'educacion'];

const IDENTITY_REASONS: Record<string, string> = {
  identidades_distintas: 'El teléfono, el DNI o el correo apuntan a otra persona',
  whatsapp_user_id: 'La identidad de WhatsApp no es de esta persona',
  dni: 'El DNI no es de esta persona',
};

function identityReason(reason: string): string {
  return IDENTITY_REASONS[reason] || 'Llegó un dato que no coincide con la persona';
}

function fichaArea(
  area: string,
  programLabels: Record<string, string> = {},
): string {
  if (area === 'educacion_ca') return programLabels.ca || 'ca';
  if (area === 'educacion_ep') return programLabels.ep || 'ep';
  if (area === 'educacion') return 'General';
  return area;
}

type ConsolidationRow = {
  contact_id: number;
  canonical_id: number;
  phone_norm: string;
  name: string;
  last_name: string;
  email: string | null;
  dni: string | null;
  area: string;
  whatsapp_user_id: string | null;
  status_label: string | null;
  advisor: string | null;
  wuid_outside: boolean;
};

function filled(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
}

function groupPhones(
  rows: ConsolidationRow[],
  programLabels: Record<string, string> = {},
) {
  const groups = new Map<string, ConsolidationRow[]>();
  for (const row of rows) {
    const list = groups.get(row.phone_norm) ?? [];
    list.push(row);
    groups.set(row.phone_norm, list);
  }
  return [...groups.entries()].map(([phone, members]) => {
    const dnis = filled(members.map((member) => {
      const digits = String(member.dni || '').replace(/\D/g, '');
      return digits.length >= 8 ? digits : '';
    }));
    const why = [
      filled(members.map((member) => member.whatsapp_user_id)).length > 1
        ? 'El WhatsApp no es el mismo en todas las fichas.'
        : '',
      dnis.length > 1 ? 'El DNI no es el mismo.' : '',
      filled(members.map((member) => member.status_label)).length > 1
        ? 'El estado del lead no es el mismo.'
        : '',
      filled(members.map((member) => member.advisor)).length > 1 ? 'El asesor no es el mismo.' : '',
      members.some((member) => member.wuid_outside)
        ? 'Ese WhatsApp también aparece con otro teléfono.'
        : '',
    ].filter(Boolean);
    return {
      phone,
      why: why.length ? why : ['Quedó pendiente al unir Educación. Compara nombre, DNI y correo.'],
      fichas: members.map((member) => ({
        id: member.contact_id,
        kept: member.contact_id === member.canonical_id,
        name: [member.name, member.last_name].filter(Boolean).join(' ') || 'Sin nombre',
        first_name: member.name || '',
        last_name: member.last_name || '',
        area: fichaArea(member.area, programLabels),
        email: member.email,
        dni: member.dni,
        whatsapp_user_id: member.whatsapp_user_id,
        status: member.status_label,
        advisor: member.advisor,
      })),
    };
  });
}
const EDUCATION_AREAS = ['educacion', 'educacion_ca', 'educacion_ep'];

export type AdminCategorySummary = {
  slug: string;
  label: string;
  segments: number;
  campaigns: number;
  flows: number;
  attributes: number;
  leads: number;
};

export type AdminAreaSummary = {
  slug: string;
  label: string;
  users: number;
  contacts: number;
  campaigns: number;
  segments: number;
  categories?: AdminCategorySummary[];
  review_contacts?: number;
  consolidation_reviews?: number;
  identity_reviews?: number;
};

function canonicalOf(area: string): string {
  if (area === 'educacion_ca' || area === 'educacion_ep') return 'educacion';
  return area;
}

function categoryOf(area: string, programSlug: string | null | undefined): string {
  if (area === 'educacion_ca') return 'ca';
  if (area === 'educacion_ep') return 'ep';
  return programSlug?.trim() || 'general';
}

@Injectable()
export class AdminAreasService {
  constructor(private readonly prisma: PrismaService) {}

  async listSummaries(): Promise<AdminAreaSummary[]> {
    const [users, contacts, campaigns, segments, education] = await Promise.all([
      this.prisma.users.groupBy({ by: ['area'], _count: { _all: true } }),
      this.prisma.contacts.groupBy({ by: ['area'], _count: { _all: true } }),
      this.prisma.campaigns.groupBy({ by: ['area'], _count: { _all: true } }),
      this.prisma.segment_definitions.groupBy({ by: ['area'], _count: { _all: true } }),
      this.educationBreakdown(),
    ]);

    const fold = (rows: { area: string; _count: { _all: number } }[]) => {
      const map = new Map<string, number>();
      for (const row of rows) {
        const key = canonicalOf(row.area);
        map.set(key, (map.get(key) ?? 0) + row._count._all);
      }
      return map;
    };
    const usersMap = fold(users);
    const contactsMap = fold(contacts);
    const campaignsMap = fold(campaigns);
    const segmentsMap = fold(segments);

    return canonicalBusinessAreas()
      .sort((left, right) => AREA_ORDER.indexOf(left) - AREA_ORDER.indexOf(right))
      .map((slug) => ({
        slug,
        label: AREA_LABELS[slug] || slug,
        users: usersMap.get(slug) ?? 0,
        contacts: contactsMap.get(slug) ?? 0,
        campaigns: campaignsMap.get(slug) ?? 0,
        segments: segmentsMap.get(slug) ?? 0,
        ...(slug === 'educacion' ? education : {}),
      }));
  }

  private async educationBreakdown(): Promise<
    Pick<AdminAreaSummary, 'categories' | 'review_contacts' | 'consolidation_reviews' | 'identity_reviews'>
  > {
    const [programs, segmentRows, flowRows, attributeRows, leadRows, campaignRows, reviewContacts, identityReviews, consolidationReviews] =
      await Promise.all([
        this.prisma.business_programs.findMany({
          where: { business_area: { slug: 'educacion' } },
          select: { id: true, slug: true },
        }),
        this.prisma.segment_definitions.findMany({
          where: { area: { in: EDUCATION_AREAS } },
          select: { area: true, program: { select: { slug: true } } },
        }),
        this.prisma.flows.findMany({
          where: { area: { in: EDUCATION_AREAS } },
          select: { area: true, program: { select: { slug: true } } },
        }),
        this.prisma.contact_attribute_definitions.findMany({
          where: { area: { in: EDUCATION_AREAS } },
          select: { area: true, program: { select: { slug: true } } },
        }),
        this.prisma.contact_origins.groupBy({
          by: ['area', 'program_id'],
          where: { area: { in: EDUCATION_AREAS } },
          _count: { _all: true },
        }),
        this.prisma.$queryRaw<{ slug: string; n: number }[]>`
          SELECT
            CASE
              WHEN c.area = 'educacion_ca' THEN 'ca'
              WHEN c.area = 'educacion_ep' THEN 'ep'
              WHEN l.program_id IS NULL AND COALESCE(BTRIM(l.program_key), '') = '' THEN 'general'
              ELSE COALESCE(p.slug, NULLIF(BTRIM(l.program_key), ''), 'general')
            END AS slug,
            COUNT(*)::int AS n
          FROM campaigns c
          LEFT JOIN whatsapp_lines l ON l.id = c.whatsapp_line_id
          LEFT JOIN business_programs p ON p.id = l.program_id
          WHERE c.area IN ('educacion', 'educacion_ca', 'educacion_ep')
          GROUP BY 1
        `,
        this.prisma.contacts.count({
          where: { area: { in: ['educacion_ca', 'educacion_ep'] } },
        }),
        this.prisma.person_identity_reviews.count({
          where: { business_area: { slug: 'educacion' } },
        }),
        this.prisma.$queryRaw<{ n: number }[]>`
          SELECT CASE
            WHEN to_regclass('public.education_consolidation_map') IS NULL THEN 0
            ELSE (
              SELECT COUNT(*) FROM education_consolidation_map WHERE decision = 'review'
            )
          END::int AS n
        `,
      ]);

    const programSlug = new Map(programs.map((row) => [row.id, row.slug]));
    const bump = (map: Map<string, number>, slug: string, amount = 1) => {
      map.set(slug, (map.get(slug) ?? 0) + amount);
    };
    const segments = new Map<string, number>();
    const flows = new Map<string, number>();
    const attributes = new Map<string, number>();
    const leads = new Map<string, number>();
    const campaignCounts = new Map(campaignRows.map((row) => [row.slug, row.n]));
    for (const row of segmentRows) bump(segments, categoryOf(row.area, row.program?.slug));
    for (const row of flowRows) bump(flows, categoryOf(row.area, row.program?.slug));
    for (const row of attributeRows) bump(attributes, categoryOf(row.area, row.program?.slug));
    for (const row of leadRows) {
      bump(
        leads,
        categoryOf(row.area, row.program_id ? programSlug.get(row.program_id) : null),
        row._count._all,
      );
    }

    const slugs = ['general', ...programs.map((row) => row.slug)];
    return {
      categories: slugs.map((slug) => ({
        slug,
        label: slug === 'general' ? 'General' : slug.toUpperCase(),
        segments: segments.get(slug) ?? 0,
        campaigns: campaignCounts.get(slug) ?? 0,
        flows: flows.get(slug) ?? 0,
        attributes: attributes.get(slug) ?? 0,
        leads: leads.get(slug) ?? 0,
      })),
      review_contacts: reviewContacts,
      consolidation_reviews: consolidationReviews[0]?.n ?? 0,
      identity_reviews: identityReviews,
    };
  }

  async listCategories(areaSlug: string) {
    const area = await this.requireArea(areaSlug);
    const programs = await this.prisma.business_programs.findMany({
      where: { business_area_id: area.id },
      orderBy: [{ sort_order: 'asc' }, { slug: 'asc' }],
      select: { id: true, slug: true, label: true, active: true },
    });
    const lines = await this.prisma.whatsapp_lines.groupBy({
      by: ['program_id'],
      where: { business_area_id: area.id, active: true },
      _count: { _all: true },
    });
    const lineCount = new Map(lines.map((row) => [row.program_id, row._count._all]));
    return [
      { id: null, slug: 'general', label: 'General', active: true, lines: lineCount.get(null) ?? 0 },
      ...programs.map((program) => ({
        id: program.id,
        slug: program.slug,
        label: program.label,
        active: program.active,
        lines: lineCount.get(program.id) ?? 0,
      })),
    ];
  }

  async listAccessOptions(areaSlug: string) {
    const area = await this.requireArea(areaSlug);
    const [lines, segments] = await Promise.all([
      this.prisma.whatsapp_lines.findMany({
        where: { business_area_id: area.id, active: true },
        orderBy: [{ label: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          label: true,
          display_phone_number: true,
          program: { select: { slug: true, label: true } },
        },
      }),
      this.prisma.segment_definitions.findMany({
        where: { business_area_id: area.id, active: true },
        orderBy: [{ sort_order: 'asc' }, { label: 'asc' }],
        select: {
          id: true,
          slug: true,
          label: true,
          program: { select: { slug: true, label: true } },
        },
      }),
    ]);
    return {
      lines: lines.map((line) => ({
        id: line.id,
        label: line.label,
        display_phone_number: line.display_phone_number,
        program_slug: line.program?.slug ?? 'general',
        program_label: line.program?.label ?? 'General',
      })),
      segments: segments.map((segment) => ({
        id: segment.id,
        slug: segment.slug,
        label: segment.label,
        program_slug: segment.program?.slug ?? 'general',
        program_label: segment.program?.label ?? 'General',
      })),
    };
  }

  async createCategory(areaSlug: string, input: { slug: string; label: string }) {
    const area = await this.requireArea(areaSlug);
    const slug = input.slug.trim().toLowerCase();
    const label = input.label.trim();
    if (slug === 'general' || !/^[a-z][a-z0-9_]{0,9}$/.test(slug)) {
      throw new BadRequestException('Usa un identificador corto, sin la palabra general');
    }
    if (label.length < 2) throw new BadRequestException('Falta el nombre');
    try {
      return await this.prisma.business_programs.create({
        data: { business_area_id: area.id, slug, label },
        select: { id: true, slug: true, label: true, active: true },
      });
    } catch (error) {
      if (error instanceof Error && 'code' in error && (error as { code?: string }).code === 'P2002') {
        throw new BadRequestException('Esa categoría ya existe');
      }
      throw error;
    }
  }

  async updateCategory(areaSlug: string, slug: string, input: { label?: string; active?: boolean }) {
    if (slug === 'general') throw new BadRequestException('General no se desactiva');
    const area = await this.requireArea(areaSlug);
    const program = await this.prisma.business_programs.findFirst({
      where: { business_area_id: area.id, slug },
    });
    if (!program) throw new NotFoundException('Categoría no encontrada');
    if (input.active === false) {
      const lines = await this.prisma.whatsapp_lines.count({
        where: { program_id: program.id, active: true },
      });
      if (lines > 0) {
        throw new BadRequestException('Pasa sus líneas a otra categoría antes de darla de baja');
      }
    }
    return this.prisma.business_programs.update({
      where: { id: program.id },
      data: {
        ...(input.label?.trim() ? { label: input.label.trim() } : {}),
        ...(input.active === undefined ? {} : { active: input.active }),
        updated_at: new Date(),
      },
      select: { id: true, slug: true, label: true, active: true },
    });
  }

  async listConflicts(requestedPage = 1) {
    const identityRows = await this.prisma.person_identity_reviews.findMany({
      where: { resolved_at: null },
      orderBy: { created_at: 'desc' },
      take: 100,
      include: {
        person: { select: { name: true, last_name: true, phone: true, email: true, dni: true, whatsapp_user_id: true } },
      },
    });
    const identity = identityRows.map((row) => ({
      id: row.id,
      person_id: row.person_id,
      person_name: [row.person.name, row.person.last_name].filter(Boolean).join(' ') || 'Sin nombre',
      reason: identityReason(row.reason),
      stored_phone: row.person.phone,
      stored_dni: row.person.dni,
      stored_email: row.person.email,
      stored_whatsapp_user_id: row.person.whatsapp_user_id,
      phone: row.phone,
      dni: row.dni,
      email: row.email,
      whatsapp_user_id: row.whatsapp_user_id,
    }));
    try {
      const counts = await this.prisma.$queryRaw<{ pending: number; done: number; joined: number }[]>`
        SELECT
          COUNT(DISTINCT phone_norm) FILTER (WHERE decision = 'review')::int AS pending,
          COUNT(DISTINCT phone_norm) FILTER (WHERE decision = 'separate')::int AS done,
          COUNT(DISTINCT phone_norm) FILTER (WHERE decision = 'joined')::int AS joined
        FROM education_consolidation_map
      `;
      const pending = counts[0]?.pending ?? 0;
      const done = counts[0]?.done ?? 0;
      const joined = counts[0]?.joined ?? 0;
      const pageSize = 40;
      const pages = Math.max(1, Math.ceil(pending / pageSize));
      const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pages);
      const offset = (page - 1) * pageSize;
      const [rows, educationPrograms] = await Promise.all([
        this.prisma.$queryRaw<ConsolidationRow[]>`
          SELECT
            m.contact_id::int AS contact_id,
            m.canonical_id::int AS canonical_id,
            m.phone_norm,
            c.name,
            c.last_name,
            c.email,
            c.dni,
            c.area,
            c.whatsapp_user_id,
            ls.label AS status_label,
            ${advisorLabelSql('u')} AS advisor,
            EXISTS (
              SELECT 1 FROM contacts other
              WHERE other.whatsapp_user_id = c.whatsapp_user_id
                AND other.id <> c.id
                AND NULLIF(REGEXP_REPLACE(COALESCE(other.phone, ''), '\\D', '', 'g'), '')
                  IS DISTINCT FROM m.phone_norm
            ) AS wuid_outside
          FROM education_consolidation_map m
          JOIN contacts c ON c.id = m.contact_id
          LEFT JOIN lead_status_definitions ls ON ls.id = c.lead_status_id
          LEFT JOIN LATERAL (
            SELECT assigned_user_id
            FROM education_lead_cycles ec
            WHERE ec.contact_id = c.id
            ORDER BY ec.last_interaction_at DESC
            LIMIT 1
          ) cycle ON TRUE
          LEFT JOIN users u ON u.id = cycle.assigned_user_id
          WHERE m.decision = 'review'
            AND m.phone_norm IN (
              SELECT phone_norm
              FROM education_consolidation_map
              WHERE decision = 'review'
              GROUP BY phone_norm
              ORDER BY phone_norm
              LIMIT ${pageSize}
              OFFSET ${offset}
            )
          ORDER BY m.phone_norm, (m.contact_id = m.canonical_id) DESC, m.contact_id
        `,
        this.prisma.business_programs.findMany({
          where: {
            slug: { in: ['ca', 'ep'] },
            business_area: { slug: 'educacion' },
          },
          select: { slug: true, label: true },
        }),
      ]);
      const programLabels = Object.fromEntries(
        educationPrograms.map((row) => [row.slug, row.label]),
      );
      return {
        page,
        page_size: pageSize,
        phone_pending: pending,
        phone_done: done,
        phone_joined: joined,
        phones: groupPhones(rows, programLabels),
        identity,
      };
    } catch {
      return { page: 1, page_size: 40, phone_pending: 0, phone_done: 0, phone_joined: 0, phones: [], identity };
    }
  }

  async separateConsolidationPhone(phone: string) {
    const normalized = phone.replace(/\D/g, '');
    if (!normalized) throw new BadRequestException('Falta el teléfono');
    const updated = await this.prisma.$executeRaw`
      UPDATE education_consolidation_map
      SET decision = 'separate'
      WHERE phone_norm = ${normalized} AND decision = 'review'
    `;
    if (!updated) throw new BadRequestException('Ese teléfono ya no está en revisión');
    return { phone: normalized, decision: 'separate' };
  }

  async mergeConsolidationPhone(input: {
    phone: string;
    name: string;
    last_name: string;
    email: string;
    dni: string;
  }) {
    const normalized = input.phone.replace(/\D/g, '');
    const name = input.name.trim();
    const lastName = input.last_name.trim();
    const email = input.email.trim() || null;
    const dni = input.dni.trim() || null;
    if (!normalized) throw new BadRequestException('Falta el teléfono');
    if (name.length < 2) throw new BadRequestException('Falta el nombre');
    if (name.length > 150 || lastName.length > 150) throw new BadRequestException('El nombre es demasiado largo');
    if (email && email.length > 255) throw new BadRequestException('El correo es demasiado largo');
    if (dni && dni.length > 32) throw new BadRequestException('El DNI es demasiado largo');

    const rows = await this.prisma.$queryRaw<{ contact_id: number; canonical_id: number }[]>`
      SELECT contact_id::int AS contact_id, canonical_id::int AS canonical_id
      FROM education_consolidation_map
      WHERE phone_norm = ${normalized} AND decision = 'review'
    `;
    if (!rows.length) throw new BadRequestException('Ese teléfono ya no está en revisión');
    const canonicalId = rows[0].canonical_id;
    if (!rows.some((row) => row.contact_id === canonicalId)) {
      throw new BadRequestException('No está la ficha que se conserva');
    }
    const donorIds = rows.map((row) => row.contact_id).filter((id) => id !== canonicalId);
    if (!donorIds.length) throw new BadRequestException('No hay otra ficha para unir');

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`ALTER TABLE contacts DISABLE TRIGGER USER`;
        await tx.$executeRaw`ALTER TABLE people DISABLE TRIGGER USER`;
        try {
          for (const donorId of donorIds) {
            await moveDonorOntoKeep(tx, donorId, canonicalId);
            await deleteDonorContact(tx, donorId);
          }
          await tx.$executeRaw`
            UPDATE contacts
            SET name = ${name}, last_name = ${lastName}, email = ${email}, dni = ${dni}, updated_at = NOW()
            WHERE id = ${canonicalId}
          `;
          await tx.$executeRaw`
            UPDATE people person
            SET name = contact.name,
                last_name = contact.last_name,
                email = contact.email,
                dni = contact.dni,
                phone = contact.phone,
                whatsapp_user_id = contact.whatsapp_user_id,
                updated_at = NOW()
            FROM contacts contact
            WHERE contact.id = ${canonicalId} AND person.id = contact.person_id
          `;
          await tx.$executeRaw`
            UPDATE education_consolidation_map
            SET decision = 'joined'
            WHERE phone_norm = ${normalized} AND decision = 'review'
          `;
        } finally {
          await tx.$executeRaw`ALTER TABLE contacts ENABLE TRIGGER USER`;
          await tx.$executeRaw`ALTER TABLE people ENABLE TRIGGER USER`;
        }
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('contacts_area_dni')) {
        throw new BadRequestException('Ese DNI ya está en otra ficha de la misma área');
      }
      if (message.includes('contacts_area_email')) {
        throw new BadRequestException('Ese correo ya está en otra ficha de la misma área');
      }
      if (message.includes('contacts_area_phone')) {
        throw new BadRequestException('Ese teléfono ya está en otra ficha de la misma área');
      }
      throw error;
    }
    return { phone: normalized, contact_id: canonicalId, decision: 'joined' };
  }

  async separateConsolidation(contactId: number) {
    const updated = await this.prisma.$executeRaw`
      UPDATE education_consolidation_map
      SET decision = 'separate'
      WHERE contact_id = ${contactId} AND decision = 'review'
    `;
    if (!updated) throw new BadRequestException('Ese caso ya no está en revisión');
    return { contact_id: contactId, decision: 'separate' };
  }

  async applyIdentityReview(
    id: number,
    input: { phone?: string; dni?: string; email?: string; whatsapp_user_id?: string },
  ) {
    const row = await this.prisma.person_identity_reviews.findUnique({ where: { id } });
    if (!row || row.resolved_at) throw new NotFoundException('Ese conflicto ya no está pendiente');
    const phone = input.phone?.trim() || null;
    const dni = input.dni?.trim() || null;
    const email = input.email?.trim() || null;
    const whatsappUserId = input.whatsapp_user_id?.trim() || null;
    if (phone && phone.length > 20) throw new BadRequestException('El teléfono es demasiado largo');
    if (dni && dni.length > 32) throw new BadRequestException('El DNI es demasiado largo');
    if (email && email.length > 255) throw new BadRequestException('El correo es demasiado largo');
    if (whatsappUserId && whatsappUserId.length > 132) {
      throw new BadRequestException('La identidad de WhatsApp es demasiado larga');
    }
    try {
      await this.prisma.$transaction([
        this.prisma.people.update({
          where: { id: row.person_id },
          data: {
            phone,
            dni,
            email,
            whatsapp_user_id: whatsappUserId,
            updated_at: new Date(),
          },
        }),
        this.prisma.person_identity_reviews.update({
          where: { id },
          data: { resolved_at: new Date() },
        }),
      ]);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const unique = typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === 'P2002';
      if (unique && message.includes('dni')) {
        throw new BadRequestException('Ese DNI ya está en otra ficha de la misma área');
      }
      if (unique && message.includes('email')) {
        throw new BadRequestException('Ese correo ya está en otra ficha de la misma área');
      }
      if (unique && message.includes('phone')) {
        throw new BadRequestException('Ese teléfono ya está en otra ficha de la misma área');
      }
      if (unique) throw new BadRequestException('Esa identidad de WhatsApp ya está en otra ficha');
      throw error;
    }
    return { id, resolved: true, applied: true };
  }

  async resolveIdentityReview(id: number) {
    const row = await this.prisma.person_identity_reviews.findUnique({ where: { id } });
    if (!row || row.resolved_at) throw new NotFoundException('Ese conflicto ya no está pendiente');
    await this.prisma.person_identity_reviews.update({
      where: { id },
      data: { resolved_at: new Date() },
    });
    return { id, resolved: true };
  }

  /**
   * Clones en la misma área con el mismo person_id: uno (o más) con teléfono y
   * hermanos con phone NULL. Esos clones hacen fallar sync_person_contacts (P2002).
   */
  async previewNullPhoneClones(area = 'educacion'): Promise<NullPhoneClonesPreview> {
    const areaSlug = String(area || 'educacion').trim() || 'educacion';
    const rows = await this.prisma.$queryRaw<NullPhoneCloneGroupRow[]>`
      WITH members AS (
        SELECT
          c.person_id,
          c.id,
          c.phone,
          c.name,
          c.active,
          NULLIF(BTRIM(c.phone), '') AS phone_norm
        FROM contacts c
        WHERE c.area = ${areaSlug}
      ),
      grouped AS (
        SELECT
          person_id,
          COUNT(*)::int AS n,
          COUNT(*) FILTER (WHERE phone_norm IS NOT NULL)::int AS with_phone,
          COUNT(DISTINCT phone_norm) FILTER (WHERE phone_norm IS NOT NULL)::int AS distinct_phones,
          COUNT(*) FILTER (WHERE phone_norm IS NULL)::int AS null_phones,
          array_agg(id ORDER BY id) AS contact_ids,
          array_agg(phone ORDER BY id) AS phones,
          array_agg(name ORDER BY id) AS names
        FROM members
        GROUP BY person_id
        HAVING COUNT(*) > 1
          AND COUNT(*) FILTER (WHERE phone_norm IS NULL) > 0
          AND COUNT(*) FILTER (WHERE phone_norm IS NOT NULL) > 0
      )
      SELECT *
      FROM grouped
      ORDER BY person_id
    `;

    const mergeable = rows.filter((row) => row.distinct_phones === 1);
    const ambiguous = rows.filter((row) => row.distinct_phones !== 1);
    const donorsMergeable = mergeable.reduce((acc, row) => acc + row.null_phones, 0);

    return {
      area: areaSlug,
      groups_total: rows.length,
      groups_mergeable: mergeable.length,
      groups_ambiguous: ambiguous.length,
      donors_mergeable: donorsMergeable,
      samples: mergeable.slice(0, 20).map((row) => ({
        person_id: row.person_id,
        keep_id: this.pickKeepId(row),
        donor_ids: this.pickDonorIds(row),
        phones: row.phones,
        names: row.names,
      })),
      ambiguous_samples: ambiguous.slice(0, 10).map((row) => ({
        person_id: row.person_id,
        contact_ids: row.contact_ids,
        phones: row.phones,
        names: row.names,
        distinct_phones: row.distinct_phones,
      })),
    };
  }

  async applyNullPhoneClones(input?: {
    area?: string;
    limit?: number;
  }): Promise<NullPhoneClonesApplyResult> {
    const areaSlug = String(input?.area || 'educacion').trim() || 'educacion';
    const limit = Math.min(500, Math.max(1, Number(input?.limit ?? 100) || 100));
    const preview = await this.previewNullPhoneClones(areaSlug);

    const rows = await this.prisma.$queryRaw<NullPhoneCloneGroupRow[]>`
      WITH members AS (
        SELECT
          c.person_id,
          c.id,
          c.phone,
          c.name,
          NULLIF(BTRIM(c.phone), '') AS phone_norm
        FROM contacts c
        WHERE c.area = ${areaSlug}
      ),
      grouped AS (
        SELECT
          person_id,
          COUNT(*)::int AS n,
          COUNT(*) FILTER (WHERE phone_norm IS NOT NULL)::int AS with_phone,
          COUNT(DISTINCT phone_norm) FILTER (WHERE phone_norm IS NOT NULL)::int AS distinct_phones,
          COUNT(*) FILTER (WHERE phone_norm IS NULL)::int AS null_phones,
          array_agg(id ORDER BY id) AS contact_ids,
          array_agg(phone ORDER BY id) AS phones,
          array_agg(name ORDER BY id) AS names
        FROM members
        GROUP BY person_id
        HAVING COUNT(*) > 1
          AND COUNT(*) FILTER (WHERE phone_norm IS NULL) > 0
          AND COUNT(*) FILTER (WHERE phone_norm IS NOT NULL) > 0
          AND COUNT(DISTINCT phone_norm) FILTER (WHERE phone_norm IS NOT NULL) = 1
      )
      SELECT * FROM grouped
      ORDER BY person_id
      LIMIT ${limit}
    `;

    let donorsDeleted = 0;
    const mergedSamples: NullPhoneClonesApplyResult['merged_samples'] = [];
    const errors: Array<{ person_id: number; message: string }> = [];

    for (const row of rows) {
      const keepId = this.pickKeepId(row);
      const donorIds = this.pickDonorIds(row);
      if (!keepId || !donorIds.length) continue;
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`ALTER TABLE contacts DISABLE TRIGGER USER`;
          await tx.$executeRaw`ALTER TABLE people DISABLE TRIGGER USER`;
          try {
            for (const donorId of donorIds) {
              await moveDonorOntoKeep(tx, donorId, keepId);
              await deleteDonorContact(tx, donorId);
            }
          } finally {
            await tx.$executeRaw`ALTER TABLE contacts ENABLE TRIGGER USER`;
            await tx.$executeRaw`ALTER TABLE people ENABLE TRIGGER USER`;
          }
        });
        donorsDeleted += donorIds.length;
        if (mergedSamples.length < 20) {
          mergedSamples.push({
            person_id: row.person_id,
            keep_id: keepId,
            donor_ids: donorIds,
          });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ person_id: row.person_id, message: message.slice(0, 300) });
      }
    }

    const after = await this.previewNullPhoneClones(areaSlug);
    return {
      area: areaSlug,
      batch_limit: limit,
      groups_attempted: rows.length,
      donors_deleted: donorsDeleted,
      skipped_ambiguous: preview.groups_ambiguous,
      errors,
      merged_samples: mergedSamples,
      remaining_mergeable: after.groups_mergeable,
      remaining_donors: after.donors_mergeable,
    };
  }

  private pickKeepId(row: NullPhoneCloneGroupRow): number {
    for (let i = 0; i < row.contact_ids.length; i += 1) {
      const phone = row.phones[i];
      if (phone != null && String(phone).trim() !== '') return row.contact_ids[i];
    }
    return row.contact_ids[0];
  }

  private pickDonorIds(row: NullPhoneCloneGroupRow): number[] {
    const keepId = this.pickKeepId(row);
    const donors: number[] = [];
    for (let i = 0; i < row.contact_ids.length; i += 1) {
      const id = row.contact_ids[i];
      if (id === keepId) continue;
      const phone = row.phones[i];
      if (phone == null || String(phone).trim() === '') donors.push(id);
    }
    return donors;
  }

  /** Fichas residuales en educacion_ca / educacion_ep tras el cutover a educacion + categorías. */
  async previewEducationAliasContacts(): Promise<EducationAliasContactsPreview> {
    const rows = await this.loadEducationAliasContacts();
    const classified = await this.classifyEducationAliasContacts(rows);
    return {
      total: rows.length,
      active: rows.filter((r) => r.active).length,
      inactive: rows.filter((r) => !r.active).length,
      by_area: {
        educacion_ca: rows.filter((r) => r.area === 'educacion_ca').length,
        educacion_ep: rows.filter((r) => r.area === 'educacion_ep').length,
      },
      mergeable: classified.mergeable.length,
      create_keep: classified.createKeep.length,
      delete_orphan: classified.deleteOrphan.length,
      ambiguous: classified.ambiguous.length,
      samples: classified.mergeable.slice(0, 15).map((c) => ({
        donor_id: c.donor.id,
        donor_area: c.donor.area,
        keep_id: c.keepId!,
        action: c.action,
        match: c.match,
      })),
      create_keep_samples: classified.createKeep.slice(0, 15).map((c) => ({
        donor_id: c.donor.id,
        donor_area: c.donor.area,
        name: c.donor.name,
        whatsapp_user_id: c.donor.whatsapp_user_id,
        action: c.action,
      })),
      ambiguous_samples: classified.ambiguous.slice(0, 15).map((c) => ({
        donor_id: c.donor.id,
        donor_area: c.donor.area,
        message: c.message || 'ambiguous',
        keep_by_phone: c.keepByPhone,
        keep_by_wuid: c.keepByWuid,
      })),
    };
  }

  async applyEducationAliasContacts(input?: {
    limit?: number;
  }): Promise<EducationAliasContactsApplyResult> {
    const limit = Math.min(200, Math.max(1, Number(input?.limit ?? 100) || 100));
    const rows = await this.loadEducationAliasContacts();
    const classified = await this.classifyEducationAliasContacts(rows);
    const batch = [
      ...classified.mergeable,
      ...classified.createKeep,
      ...classified.deleteOrphan,
    ].slice(0, limit);

    let merged = 0;
    let createdKeeps = 0;
    let deleted = 0;
    const errors: Array<{ donor_id: number; message: string }> = [];
    const mergedSamples: EducationAliasContactsApplyResult['merged_samples'] = [];

    const programIds = await this.educationProgramIds();

    for (const item of batch) {
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`ALTER TABLE contacts DISABLE TRIGGER USER`;
          await tx.$executeRaw`ALTER TABLE people DISABLE TRIGGER USER`;
          try {
            let keepId = item.keepId;
            if (item.action === 'create_keep') {
              keepId = await this.createEducationKeepFromAlias(tx, item.donor, programIds);
              createdKeeps += 1;
            }
            if (item.action === 'delete_orphan') {
              await deleteDonorContact(tx, item.donor.id);
              deleted += 1;
              return;
            }
            if (!keepId) throw new Error('Falta keep_id');
            const programId =
              item.donor.area === 'educacion_ca'
                ? programIds.ca
                : item.donor.area === 'educacion_ep'
                  ? programIds.ep
                  : null;
            if (programId) {
              await tx.$executeRaw`
                INSERT INTO contact_programs (contact_id, program_id, source, first_seen_at, last_seen_at)
                VALUES (${keepId}, ${programId}, 'alias_absorb', NOW(), NOW())
                ON CONFLICT (contact_id, program_id) DO UPDATE
                SET last_seen_at = NOW()
              `;
            }
            if (item.donor.whatsapp_user_id) {
              const keep = await tx.contacts.findUnique({
                where: { id: keepId },
                select: { whatsapp_user_id: true },
              });
              if (!keep?.whatsapp_user_id) {
                await tx.$executeRaw`
                  UPDATE contacts
                  SET whatsapp_user_id = ${item.donor.whatsapp_user_id}, updated_at = NOW()
                  WHERE id = ${keepId} AND whatsapp_user_id IS NULL
                `;
              }
            }
            await moveDonorOntoKeep(tx, item.donor.id, keepId);
            await deleteDonorContact(tx, item.donor.id);
            merged += 1;
            deleted += 1;
            if (mergedSamples.length < 20) {
              mergedSamples.push({
                donor_id: item.donor.id,
                keep_id: keepId,
                action: item.action,
                match: item.match,
              });
            }
          } finally {
            await tx.$executeRaw`ALTER TABLE contacts ENABLE TRIGGER USER`;
            await tx.$executeRaw`ALTER TABLE people ENABLE TRIGGER USER`;
          }
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ donor_id: item.donor.id, message: message.slice(0, 300) });
      }
    }

    // Basura: educacion inactive sin teléfono
    let junkDeleted = 0;
    const junk = await this.prisma.contacts.findMany({
      where: {
        area: 'educacion',
        active: false,
        OR: [{ phone: null }, { phone: '' }],
      },
      select: { id: true },
      take: 50,
    });
    for (const row of junk) {
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`ALTER TABLE contacts DISABLE TRIGGER USER`;
          await tx.$executeRaw`ALTER TABLE people DISABLE TRIGGER USER`;
          try {
            await deleteDonorContact(tx, row.id);
            junkDeleted += 1;
          } finally {
            await tx.$executeRaw`ALTER TABLE contacts ENABLE TRIGGER USER`;
            await tx.$executeRaw`ALTER TABLE people ENABLE TRIGGER USER`;
          }
        });
      } catch {
        /* ignore if still referenced */
      }
    }

    const after = await this.previewEducationAliasContacts();
    return {
      batch_limit: limit,
      attempted: batch.length,
      merged,
      created_keeps: createdKeeps,
      deleted,
      junk_educacion_inactive_deleted: junkDeleted,
      skipped_ambiguous: classified.ambiguous.length,
      errors,
      merged_samples: mergedSamples,
      remaining: after.total,
    };
  }

  private async loadEducationAliasContacts(): Promise<EducationAliasContactRow[]> {
    return this.prisma.$queryRaw<EducationAliasContactRow[]>`
      SELECT
        c.id,
        c.area,
        c.person_id,
        c.name,
        c.last_name,
        c.phone,
        c.whatsapp_user_id,
        c.email,
        c.dni,
        c.active
      FROM contacts c
      WHERE c.area IN ('educacion_ca', 'educacion_ep')
      ORDER BY c.id
    `;
  }

  private async classifyEducationAliasContacts(
    rows: EducationAliasContactRow[],
  ): Promise<{
    mergeable: EducationAliasClassified[];
    createKeep: EducationAliasClassified[];
    deleteOrphan: EducationAliasClassified[];
    ambiguous: EducationAliasClassified[];
  }> {
    const mergeable: EducationAliasClassified[] = [];
    const createKeep: EducationAliasClassified[] = [];
    const deleteOrphan: EducationAliasClassified[] = [];
    const ambiguous: EducationAliasClassified[] = [];

    for (const donor of rows) {
      const phone = donor.phone?.trim() || null;
      const wuid = donor.whatsapp_user_id?.trim() || null;

      const byPhone = phone
        ? await this.prisma.contacts.findFirst({
            where: { area: 'educacion', phone },
            select: { id: true },
          })
        : null;
      const byWuid = wuid
        ? await this.prisma.contacts.findFirst({
            where: { area: 'educacion', whatsapp_user_id: wuid },
            select: { id: true },
          })
        : null;

      if (byPhone && byWuid && byPhone.id !== byWuid.id) {
        ambiguous.push({
          donor,
          action: 'ambiguous',
          keepId: null,
          match: null,
          keepByPhone: byPhone.id,
          keepByWuid: byWuid.id,
          message: 'phone y BSUID apuntan a fichas educacion distintas',
        });
        continue;
      }

      if (byPhone || byWuid) {
        mergeable.push({
          donor,
          action: 'merge',
          keepId: (byPhone ?? byWuid)!.id,
          match: byPhone ? 'phone' : 'wuid',
        });
        continue;
      }

      if (wuid || phone) {
        createKeep.push({
          donor,
          action: 'create_keep',
          keepId: null,
          match: wuid ? 'wuid' : 'phone',
        });
        continue;
      }

      deleteOrphan.push({
        donor,
        action: 'delete_orphan',
        keepId: null,
        match: null,
      });
    }

    return { mergeable, createKeep, deleteOrphan, ambiguous };
  }

  private async educationProgramIds(): Promise<{ ca: number | null; ep: number | null }> {
    const rows = await this.prisma.business_programs.findMany({
      where: {
        slug: { in: ['ca', 'ep'] },
        business_area: { slug: 'educacion' },
      },
      select: { id: true, slug: true },
    });
    return {
      ca: rows.find((r) => r.slug === 'ca')?.id ?? null,
      ep: rows.find((r) => r.slug === 'ep')?.id ?? null,
    };
  }

  private async createEducationKeepFromAlias(
    tx: Parameters<typeof moveDonorOntoKeep>[0],
    donor: EducationAliasContactRow,
    programIds: { ca: number | null; ep: number | null },
  ): Promise<number> {
    const areaRow = await tx.business_areas.findFirst({
      where: { slug: 'educacion' },
      select: { id: true },
    });
    if (!areaRow) throw new Error('Falta business_area educacion');

    const created = await tx.contacts.create({
      data: {
        person_id: donor.person_id,
        business_area_id: areaRow.id,
        area: 'educacion',
        name: donor.name || '',
        last_name: donor.last_name || '',
        phone: donor.phone?.trim() || null,
        whatsapp_user_id: donor.whatsapp_user_id?.trim() || null,
        email: donor.email,
        dni: donor.dni,
        opt_in: true,
        active: true,
      },
      select: { id: true },
    });

    const programId =
      donor.area === 'educacion_ca'
        ? programIds.ca
        : donor.area === 'educacion_ep'
          ? programIds.ep
          : null;
    if (programId) {
      await tx.$executeRaw`
        INSERT INTO contact_programs (contact_id, program_id, source, first_seen_at, last_seen_at)
        VALUES (${created.id}, ${programId}, 'alias_absorb', NOW(), NOW())
        ON CONFLICT (contact_id, program_id) DO NOTHING
      `;
    }
    return created.id;
  }

  private async requireArea(slug: string) {
    const area = await this.prisma.business_areas.findFirst({
      where: { slug, active: true },
      select: { id: true, slug: true },
    });
    if (!area) throw new NotFoundException('Área no encontrada');
    return area;
  }
}

type NullPhoneCloneGroupRow = {
  person_id: number;
  n: number;
  with_phone: number;
  distinct_phones: number;
  null_phones: number;
  contact_ids: number[];
  phones: Array<string | null>;
  names: string[];
};

export type NullPhoneClonesPreview = {
  area: string;
  groups_total: number;
  groups_mergeable: number;
  groups_ambiguous: number;
  donors_mergeable: number;
  samples: Array<{
    person_id: number;
    keep_id: number;
    donor_ids: number[];
    phones: Array<string | null>;
    names: string[];
  }>;
  ambiguous_samples: Array<{
    person_id: number;
    contact_ids: number[];
    phones: Array<string | null>;
    names: string[];
    distinct_phones: number;
  }>;
};

export type NullPhoneClonesApplyResult = {
  area: string;
  batch_limit: number;
  groups_attempted: number;
  donors_deleted: number;
  skipped_ambiguous: number;
  errors: Array<{ person_id: number; message: string }>;
  merged_samples: Array<{
    person_id: number;
    keep_id: number;
    donor_ids: number[];
  }>;
  remaining_mergeable: number;
  remaining_donors: number;
};

type EducationAliasContactRow = {
  id: number;
  area: string;
  person_id: number;
  name: string;
  last_name: string;
  phone: string | null;
  whatsapp_user_id: string | null;
  email: string | null;
  dni: string | null;
  active: boolean;
};

type EducationAliasClassified = {
  donor: EducationAliasContactRow;
  action: 'merge' | 'create_keep' | 'delete_orphan' | 'ambiguous';
  keepId: number | null;
  match: 'phone' | 'wuid' | 'new' | null;
  keepByPhone?: number;
  keepByWuid?: number;
  message?: string;
};

export type EducationAliasContactsPreview = {
  total: number;
  active: number;
  inactive: number;
  by_area: { educacion_ca: number; educacion_ep: number };
  mergeable: number;
  create_keep: number;
  delete_orphan: number;
  ambiguous: number;
  samples: Array<{
    donor_id: number;
    donor_area: string;
    keep_id: number;
    action: string;
    match: string | null;
  }>;
  create_keep_samples: Array<{
    donor_id: number;
    donor_area: string;
    name: string;
    whatsapp_user_id: string | null;
    action: string;
  }>;
  ambiguous_samples: Array<{
    donor_id: number;
    donor_area: string;
    message: string;
    keep_by_phone?: number;
    keep_by_wuid?: number;
  }>;
};

export type EducationAliasContactsApplyResult = {
  batch_limit: number;
  attempted: number;
  merged: number;
  created_keeps: number;
  deleted: number;
  junk_educacion_inactive_deleted: number;
  skipped_ambiguous: number;
  errors: Array<{ donor_id: number; message: string }>;
  merged_samples: Array<{
    donor_id: number;
    keep_id: number;
    action: string;
    match: string | null;
  }>;
  remaining: number;
};
