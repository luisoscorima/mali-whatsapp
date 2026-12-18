import { BadRequestException, Injectable, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AppConfigService } from '../config/app-config.service';
import {
  BUSINESS_AREAS,
  businessReadScope,
  isValidBusinessArea,
  normalizeArea,
  type BusinessArea,
} from '../config/areas';
import {
  permissionsForRole,
  type PermissionCode,
} from '../auth/roles';
import type { AuthUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';

const EDUCATION_CATEGORIES = ['general', 'ca', 'ep'] as const;

/** El área Educación del formulario viejo es la categoría General. CA y EP siguen siendo su categoría. */
export function categoriesFromEducationSlugs(slugs: string[]): string[] {
  const found = new Set<string>();
  for (const slug of slugs) {
    if (!isValidBusinessArea(slug)) continue;
    const scope = businessReadScope(slug);
    if (scope.canonicalArea !== 'educacion') continue;
    found.add(scope.program ?? 'general');
  }
  return EDUCATION_CATEGORIES.filter((slug) => found.has(slug));
}

type EducationMembership = {
  access_mode: string;
  include_general: boolean;
  programs: { program: { slug: string; active: boolean } }[];
};

type MembershipSegment = {
  segment: { id: number; slug: string; program_id: number | null; business_area_id: number | null };
};

/** Membresía con includes usados en el hot path de auth. */
export type AccessMembership = {
  business_area_id: number;
  business_area: { id: number; slug: string; active: boolean };
  role_slug: string;
  access_mode: string;
  include_general: boolean;
  programs: {
    program_id: number;
    program: { slug: string; active: boolean };
  }[];
  lines: { line_id: number }[];
  line_exclusions: { line_id: number }[];
  segments: MembershipSegment[];
  segment_exclusions: MembershipSegment[];
  category_exits?: { category: string }[];
};

export type AccessBundle = {
  memberships: AccessMembership[];
  areaSlugs: string[];
};

export type UserAccessOverlays = {
  includeLineIds: number[];
  excludeLineIds: number[];
  includeSegmentIds: number[];
  excludeSegmentIds: number[];
};

export const EMPTY_ACCESS_OVERLAYS: UserAccessOverlays = {
  includeLineIds: [],
  excludeLineIds: [],
  includeSegmentIds: [],
  excludeSegmentIds: [],
};

/** null: la membresía todavía es la vieja y hay que leer las áreas marcadas. */
export function explicitEducationCategories(membership: EducationMembership | null): string[] | null {
  if (!membership) return null;
  const explicit = membership.access_mode === 'restricted'
    || membership.include_general
    || membership.programs.length > 0;
  if (!explicit) return null;
  if (membership.access_mode === 'all') {
    const granted = membership.programs
      .filter((grant) => grant.program.active)
      .map((grant) => grant.program.slug);
    // Legacy abierto (sin grants ni include_general): todas las categorías.
    if (!membership.include_general && granted.length === 0) {
      return [...EDUCATION_CATEGORIES];
    }
    if (membership.include_general) granted.unshift('general');
    return granted.length ? [...new Set(granted)] : [...EDUCATION_CATEGORIES];
  }
  const categories = membership.programs
    .filter((grant) => grant.program.active)
    .map((grant) => grant.program.slug);
  if (membership.include_general) categories.unshift('general');
  return [...new Set(categories)];
}

export type UserAccessPlacement = {
  primary: BusinessArea;
  extras: BusinessArea[];
  categories: string[] | null;
  overlays?: UserAccessOverlays;
};

@Injectable()
export class UserAreasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Categorías del área actual del usuario (general + programas),
   * filtradas por membership / grants. Usable sin permiso de inbox.
   */
  async listEducationCategories(
    user: AuthUser,
  ): Promise<Array<{ slug: string; label: string }>> {
    const canonical = businessReadScope(user.area).canonicalArea;
    const programs = await this.prisma.business_programs.findMany({
      where: {
        active: true,
        business_area: { slug: canonical, active: true },
      },
      orderBy: [{ sort_order: 'asc' }, { slug: 'asc' }],
      select: { slug: true, label: true },
    });
    if (!programs.length && canonical !== 'educacion') return [];
    const all = [
      { slug: 'general', label: 'General' },
      ...programs.map((program) => ({
        slug: program.slug,
        label: program.label,
      })),
    ];
    if (user.isMaster) return all;
    // El scope ya trae las categorías marcadas + las de las líneas incluidas.
    const scope = user.businessAccess;
    if (canonical === 'educacion' && scope?.canonicalArea === canonical) {
      if (!scope.categorySlugs) return all;
      const granted = new Set(scope.categorySlugs);
      return all.filter((item) => granted.has(item.slug));
    }
    const membership = await this.prisma.user_area_memberships.findFirst({
      where: {
        user_id: user.id,
        active: true,
        business_area: { slug: canonical },
      },
      include: { programs: { include: { program: true } } },
    });
    if (canonical === 'educacion') {
      const marked = await this.prisma.users.findUnique({
        where: { id: user.id },
        select: { area: true, user_areas: { select: { area: true } } },
      });
      const inherited = categoriesFromEducationSlugs([
        marked?.area ?? '',
        ...(marked?.user_areas ?? []).map((item) => item.area),
      ]);
      const explicit = explicitEducationCategories(membership);
      const allowed = new Set(explicit ?? inherited);
      // Membresía explícita vacía = sin categorías (no abrir todas).
      if (explicit && !allowed.size) return [];
      if (!allowed.size || all.every((item) => allowed.has(item.slug))) return all;
      return all.filter((item) => allowed.has(item.slug));
    }
    if (!membership || membership.access_mode !== 'restricted') return all;
    const allowed = new Set([
      ...(membership.include_general ? ['general'] : []),
      ...membership.programs
        .filter((grant) => grant.program.active)
        .map((grant) => grant.program.slug),
    ]);
    if (!allowed.size || all.every((item) => allowed.has(item.slug))) return all;
    return all.filter((item) => allowed.has(item.slug));
  }

  mergeAllowedAreas(
    primaryArea: BusinessArea,
    extraAreas: BusinessArea[],
  ): BusinessArea[] {
    const set = new Set<BusinessArea>();
    const primary = normalizeArea(primaryArea);
    if (isValidBusinessArea(primary)) set.add(primary);
    for (const item of extraAreas) {
      const area = normalizeArea(item);
      if (isValidBusinessArea(area)) set.add(area);
    }
    return Array.from(set);
  }

  async fetchExtraAreasForUser(userId: number): Promise<BusinessArea[]> {
    const rows = await this.prisma.user_areas.findMany({
      where: { user_id: userId },
      orderBy: { area: 'asc' },
      select: { area: true },
    });
    return rows
      .map((row) => normalizeArea(row.area))
      .filter((area) => isValidBusinessArea(area));
  }

  resolvePlacement(
    primaryArea: string,
    extraAreas: string[] | undefined,
    categories: string[] | undefined,
    options?: { allowEmptyCategories?: boolean },
  ): UserAccessPlacement {
    const raw = [primaryArea, ...(extraAreas ?? [])].map((area) => normalizeArea(area));
    const scopes = raw.filter((area) => isValidBusinessArea(area)).map((area) => businessReadScope(area));
    if (!scopes.length) throw new BadRequestException('Area invalida');
    const primary = scopes[0].canonicalArea;
    if (!isValidBusinessArea(primary)) throw new BadRequestException('Area invalida');
    const extras = [...new Set(scopes.slice(1).map((scope) => scope.canonicalArea))]
      .filter((area) => area !== primary && isValidBusinessArea(area));
    const education = scopes.some((scope) => scope.canonicalArea === 'educacion');
    if (!education) return { primary, extras, categories: null };
    const requested = (categories ?? [])
      .map((slug) => slug.trim().toLowerCase())
      .filter((slug) => slug === 'general' || /^[a-z][a-z0-9_]{0,9}$/.test(slug));
    const selected = categories
      ? [...new Set(requested)]
      : categoriesFromEducationSlugs(raw.filter((area) => isValidBusinessArea(area)));
    if (!selected.length && !options?.allowEmptyCategories) {
      throw new BadRequestException('Elige al menos una categoría');
    }
    return { primary, extras, categories: selected };
  }

  normalizeOverlays(input?: Partial<UserAccessOverlays> | null): UserAccessOverlays {
    const uniq = (ids: number[] | undefined) =>
      [...new Set((ids ?? []).filter((id) => Number.isInteger(id) && id > 0))];
    return {
      includeLineIds: uniq(input?.includeLineIds),
      excludeLineIds: uniq(input?.excludeLineIds),
      includeSegmentIds: uniq(input?.includeSegmentIds),
      excludeSegmentIds: uniq(input?.excludeSegmentIds),
    };
  }

  /**
   * Overlays para un PATCH: un campo undefined conserva lo guardado y un
   * array (aunque esté vacío) lo reemplaza.
   */
  async accessForUpdate(
    tx: Prisma.TransactionClient,
    userId: number,
    input: Partial<UserAccessOverlays>,
    categories: string[] | undefined,
  ): Promise<{ overlays: UserAccessOverlays; categories?: string[] }> {
    const keys: (keyof UserAccessOverlays)[] = [
      'includeLineIds',
      'excludeLineIds',
      'includeSegmentIds',
      'excludeSegmentIds',
    ];
    if (categories !== undefined && keys.every((key) => input[key] !== undefined)) {
      return { overlays: this.normalizeOverlays(input), categories };
    }
    const membership = await tx.user_area_memberships.findFirst({
      where: { user_id: userId, active: true, business_area: { slug: 'educacion' } },
      select: {
        access_mode: true,
        include_general: true,
        programs: { select: { program: { select: { slug: true, active: true } } } },
        lines: { select: { line_id: true } },
        line_exclusions: { select: { line_id: true } },
        segments: { select: { segment_id: true } },
        segment_exclusions: { select: { segment_id: true } },
      },
    });
    const merged: UserAccessOverlays = membership ? {
      includeLineIds: membership.lines.map((row) => row.line_id),
      excludeLineIds: membership.line_exclusions.map((row) => row.line_id),
      includeSegmentIds: membership.segments.map((row) => row.segment_id),
      excludeSegmentIds: membership.segment_exclusions.map((row) => row.segment_id),
    } : { ...EMPTY_ACCESS_OVERLAYS };
    for (const key of keys) {
      if (input[key] !== undefined) merged[key] = input[key];
    }
    return {
      overlays: this.normalizeOverlays(merged),
      categories: categories ?? explicitEducationCategories(membership) ?? undefined,
    };
  }

  async presentForAdmin(userId: number, primaryArea: string): Promise<UserAccessPlacement> {
    const extras = await this.fetchExtraAreasForUser(userId);
    const placement = this.resolvePlacement(primaryArea, extras, undefined, {
      allowEmptyCategories: true,
    });
    const membership = await this.prisma.user_area_memberships.findFirst({
      where: { user_id: userId, active: true, business_area: { slug: 'educacion' } },
      include: {
        programs: { include: { program: true } },
        lines: true,
        line_exclusions: true,
        segments: true,
        segment_exclusions: true,
      },
    });
    const overlays: UserAccessOverlays = {
      includeLineIds: membership?.lines.map((row) => row.line_id) ?? [],
      excludeLineIds: membership?.line_exclusions.map((row) => row.line_id) ?? [],
      includeSegmentIds: membership?.segments.map((row) => row.segment_id) ?? [],
      excludeSegmentIds:
        membership?.segment_exclusions.map((row) => row.segment_id) ?? [],
    };
    if (!placement.categories) return { ...placement, overlays };
    const explicit = explicitEducationCategories(membership);
    return {
      ...placement,
      categories: explicit ?? placement.categories,
      overlays,
    };
  }

  async replaceExtraAreasForUser(
    tx: Prisma.TransactionClient,
    userId: number,
    placement: UserAccessPlacement,
  ): Promise<void> {
    const { primary, extras } = placement;
    const overlays = this.normalizeOverlays(placement.overlays);
    await tx.user_areas.deleteMany({ where: { user_id: userId } });
    if (extras.length > 0) {
      await tx.user_areas.createMany({
        data: extras.map((area) => ({ user_id: userId, area })),
        skipDuplicates: true,
      });
    }
    await this.syncMemberships(
      tx,
      userId,
      primary,
      extras,
      placement.categories,
      overlays,
    );
  }

  private async syncMemberships(
    tx: Prisma.TransactionClient,
    userId: number,
    primary: BusinessArea,
    extras: BusinessArea[],
    educationCategories: string[] | null,
    overlays: UserAccessOverlays,
  ): Promise<void> {
    const slugs = [primary, ...extras];
    const areas = await tx.business_areas.findMany({
      where: { slug: { in: slugs }, active: true },
      select: { id: true, slug: true },
    });
    if (areas.length !== slugs.length) {
      throw new BadRequestException('Área no válida o inactiva');
    }

    const educationArea = areas.find((item) => item.slug === 'educacion');
    const selected = educationCategories ?? [];
    const activePrograms = educationArea
      ? await tx.business_programs.findMany({
          where: { active: true, business_area_id: educationArea.id },
          select: { id: true, slug: true },
        })
      : [];
    const programs = activePrograms.filter(({ slug }) => selected.includes(slug));
    if (educationArea) {
      await this.assertOverlaysForArea(tx, educationArea.id, overlays);
      if (!selected.length && !overlays.includeLineIds.length) {
        throw new BadRequestException('Elige al menos una categoría o una línea incluida');
      }
      if (programs.length !== selected.filter((slug) => slug !== 'general').length) {
        throw new BadRequestException('Categoría no válida');
      }
    }

    const user = await tx.users.findUniqueOrThrow({
      where: { id: userId },
      select: { role_slug: true },
    });
    await tx.user_area_memberships.deleteMany({
      where: { user_id: userId, business_area: { slug: { notIn: slugs } } },
    });
    const roleSlug = user.role_slug || 'asesor_comercial';
    if (educationArea) {
      await this.syncCategoryExits(tx, userId, educationArea.id, roleSlug, selected, activePrograms.map((p) => p.slug));
    }
    const educationOpen = selected.includes('general') && programs.length === activePrograms.length;
    for (const area of areas) {
      const education = area.slug === 'educacion';
      const open = !education || educationOpen;
      const membership = await tx.user_area_memberships.upsert({
        where: {
          user_id_business_area_id: {
            user_id: userId,
            business_area_id: area.id,
          },
        },
        create: {
          user_id: userId,
          business_area_id: area.id,
          role_slug: roleSlug,
          access_mode: open ? 'all' : 'restricted',
          include_general: education && selected.includes('general'),
        },
        update: {
          role_slug: roleSlug,
          access_mode: open ? 'all' : 'restricted',
          include_general: education && selected.includes('general'),
          active: true,
        },
      });
      await tx.user_program_grants.deleteMany({
        where: { membership_id: membership.id },
      });
      if (!education) continue;
      // Overlays: solo de esta membresía, para no tocar otras áreas.
      await tx.user_line_grants.deleteMany({
        where: { membership_id: membership.id },
      });
      await tx.user_line_exclusions.deleteMany({
        where: { membership_id: membership.id },
      });
      await tx.user_segment_grants.deleteMany({
        where: { membership_id: membership.id },
      });
      await tx.user_segment_exclusions.deleteMany({
        where: { membership_id: membership.id },
      });
      if (programs.length) {
        await tx.user_program_grants.createMany({
          data: programs.map((program) => ({
            membership_id: membership.id,
            program_id: program.id,
          })),
          skipDuplicates: true,
        });
      }
      if (overlays.includeLineIds.length) {
        await tx.user_line_grants.createMany({
          data: overlays.includeLineIds.map((line_id) => ({
            membership_id: membership.id,
            line_id,
          })),
          skipDuplicates: true,
        });
      }
      if (overlays.excludeLineIds.length) {
        await tx.user_line_exclusions.createMany({
          data: overlays.excludeLineIds.map((line_id) => ({
            membership_id: membership.id,
            line_id,
          })),
          skipDuplicates: true,
        });
      }
      if (overlays.includeSegmentIds.length) {
        await tx.user_segment_grants.createMany({
          data: overlays.includeSegmentIds.map((segment_id) => ({
            membership_id: membership.id,
            segment_id,
          })),
          skipDuplicates: true,
        });
      }
      if (overlays.excludeSegmentIds.length) {
        await tx.user_segment_exclusions.createMany({
          data: overlays.excludeSegmentIds.map((segment_id) => ({
            membership_id: membership.id,
            segment_id,
          })),
          skipDuplicates: true,
        });
      }
    }
  }

  /** Lo que un asesor deja queda «en salida»; lo que recupera, o todo si deja de ser asesor, se borra. */
  private async syncCategoryExits(
    tx: Prisma.TransactionClient,
    userId: number,
    businessAreaId: number,
    roleSlug: string,
    selected: string[],
    activePrograms: string[],
  ): Promise<void> {
    const before = await tx.user_area_memberships.findFirst({
      where: { user_id: userId, business_area_id: businessAreaId, active: true },
      select: {
        id: true, role_slug: true, access_mode: true, include_general: true,
        programs: { select: { program: { select: { slug: true, active: true } } } },
      },
    });
    if (!before) return;
    const advisor = roleSlug === 'asesor_comercial';
    await tx.user_category_exits.deleteMany({
      where: { membership_id: before.id, ...(advisor ? { category: { in: selected } } : {}) },
    });
    if (!advisor || before.role_slug !== 'asesor_comercial') return;
    const had = explicitEducationCategories(before) ?? ['general', ...activePrograms];
    const left = had.filter((slug) => !selected.includes(slug));
    if (left.length) {
      await tx.user_category_exits.createMany({
        data: left.map((category) => ({ membership_id: before.id, category })),
        skipDuplicates: true,
      });
    }
  }

  private async assertOverlaysForArea(
    tx: Prisma.TransactionClient,
    businessAreaId: number,
    overlays: UserAccessOverlays,
  ): Promise<void> {
    const lineIds = [
      ...new Set([...overlays.includeLineIds, ...overlays.excludeLineIds]),
    ];
    if (lineIds.length) {
      const lines = await tx.whatsapp_lines.findMany({
        where: { id: { in: lineIds }, business_area_id: businessAreaId },
        select: { id: true },
      });
      if (lines.length !== lineIds.length) {
        throw new BadRequestException('Línea no válida para el área');
      }
    }
    const overlap = overlays.includeLineIds.filter((id) =>
      overlays.excludeLineIds.includes(id),
    );
    if (overlap.length) {
      throw new BadRequestException(
        'Una línea no puede estar incluida y excluida a la vez',
      );
    }
    const segmentIds = [
      ...new Set([
        ...overlays.includeSegmentIds,
        ...overlays.excludeSegmentIds,
      ]),
    ];
    if (segmentIds.length) {
      const segments = await tx.segment_definitions.findMany({
        where: { id: { in: segmentIds }, business_area_id: businessAreaId },
        select: { id: true },
      });
      if (segments.length !== segmentIds.length) {
        throw new BadRequestException('Segmento no válido para el área');
      }
    }
    const segmentOverlap = overlays.includeSegmentIds.filter((id) =>
      overlays.excludeSegmentIds.includes(id),
    );
    if (segmentOverlap.length) {
      throw new BadRequestException(
        'Un segmento no puede estar incluido y excluido a la vez',
      );
    }
  }

  /**
   * Una sola carga de memberships + áreas marcadas (evita 2× memberships y 2× areaSlugs).
   */
  async loadAccessBundle(userId: number): Promise<AccessBundle> {
    const segment = { select: { id: true, slug: true, program_id: true, business_area_id: true } } as const;
    const [userRow, memberships] = await Promise.all([
      this.prisma.users.findUnique({
        where: { id: userId },
        select: {
          area: true,
          user_areas: { orderBy: { area: 'asc' }, select: { area: true } },
        },
      }),
      this.prisma.user_area_memberships.findMany({
        where: {
          user_id: userId,
          active: true,
          business_area: { active: true },
        },
        include: {
          business_area: true,
          programs: { include: { program: true } },
          lines: true,
          line_exclusions: true,
          segments: { select: { segment } },
          segment_exclusions: { select: { segment } },
          category_exits: { select: { category: true } },
        },
      }),
    ]);
    const extras = (userRow?.user_areas ?? [])
      .map((row) => normalizeArea(row.area))
      .filter((area) => isValidBusinessArea(area));
    const areaSlugs = [userRow?.area ?? '', ...extras];
    return { memberships, areaSlugs };
  }

  /** Deriva allowedAreas en memoria (misma lógica que antes). */
  allowedAreasFromBundle(
    bundle: AccessBundle,
    isMaster: boolean,
  ): BusinessArea[] {
    if (isMaster) return [...BUSINESS_AREAS];
    const marked = categoriesFromEducationSlugs(bundle.areaSlugs);
    return BUSINESS_AREAS.filter((slug) => {
      const scope = businessReadScope(slug);
      const membership = bundle.memberships.find(
        (m) => m.business_area.slug === scope.canonicalArea,
      );
      if (!membership) return false;
      if (scope.canonicalArea !== 'educacion') return true;
      const explicit = explicitEducationCategories(membership);
      const categories = explicit ?? marked;
      const open =
        (explicit === null && !categories.length) ||
        EDUCATION_CATEGORIES.every((item) => categories.includes(item));
      if (open || !scope.program) return true;
      return categories.includes(scope.program);
    });
  }

  async fetchAllowedAreasForUser(input: {
    userId: number;
    primaryArea: BusinessArea;
    isMaster: boolean;
  }): Promise<BusinessArea[]> {
    if (input.isMaster) return [...BUSINESS_AREAS];
    const bundle = await this.loadAccessBundle(input.userId);
    return this.allowedAreasFromBundle(bundle, false);
  }

  resolveActiveArea(
    sessionArea: unknown,
    primaryArea: BusinessArea,
    allowedAreas: BusinessArea[],
  ): BusinessArea {
    const primary = normalizeArea(primaryArea);
    const allowed = allowedAreas.filter(isValidBusinessArea);
    if (!allowed.length) throw new ForbiddenException('No tienes acceso a un área activa');
    let candidate = normalizeArea(sessionArea);
    if (!allowed.includes(candidate)) {
      candidate = allowed.includes(primary) ? primary : allowed[0];
    }
    if (isValidBusinessArea(candidate)) {
      const canonical = businessReadScope(candidate).canonicalArea;
      if (canonical !== candidate && allowed.includes(canonical)) return canonical;
    }
    return candidate;
  }

  /**
   * Áreas + acceso de negocio para un usuario provisioned, con lecturas unificadas.
   */
  async resolveProvisionedAccess(input: {
    userId: number;
    primaryArea: BusinessArea;
    isMaster: boolean;
    sessionArea: unknown;
  }): Promise<{
    allowedAreas: BusinessArea[];
    area: BusinessArea;
    access?: { roleSlug: string; scope: import('../business-model/business-access.context').BusinessAccessScope };
  }> {
    if (input.isMaster) {
      const allowedAreas = [...BUSINESS_AREAS];
      const area = this.resolveActiveArea(
        input.sessionArea,
        input.primaryArea,
        allowedAreas,
      );
      return { allowedAreas, area };
    }
    const bundle = await this.loadAccessBundle(input.userId);
    const allowedAreas = this.allowedAreasFromBundle(bundle, false);
    const area = this.resolveActiveArea(
      input.sessionArea,
      input.primaryArea,
      allowedAreas,
    );
    const access = await this.businessAccessFromBundle(bundle, area);
    return { allowedAreas, area, access };
  }

  async resolveBusinessAccess(userId: number, area: string) {
    const bundle = await this.loadAccessBundle(userId);
    return this.businessAccessFromBundle(bundle, area);
  }

  async businessAccessFromBundle(bundle: AccessBundle, area: string) {
    const scope = businessReadScope(area);
    const membership = bundle.memberships.find(
      (m) => m.business_area.slug === scope.canonicalArea,
    );
    if (!membership) throw new ForbiddenException('Sin membresía activa en el área');
    // Programas que concede la categoría marcada. Base para resolver líneas:
    // una línea incluida aporta su categoría a los contactos, no las demás
    // líneas de esa categoría.
    let categoryProgramIds = membership.programs
      .filter((g) => g.program.active)
      .map((g) => g.program_id);
    const includeIds = membership.lines.map((g) => g.line_id);
    const excludeIds = membership.line_exclusions.map((g) => g.line_id);
    const segmentRefs = (grants: MembershipSegment[]) => grants.map(({ segment }) => {
      if (segment.business_area_id !== membership.business_area_id) {
        throw new ForbiddenException('El segmento asignado no pertenece al área');
      }
      return { id: segment.id, slug: segment.slug, programId: segment.program_id };
    });
    const segmentInclude = segmentRefs(membership.segments);
    const segmentExclude = segmentRefs(membership.segment_exclusions);
    let restricted = membership.access_mode === 'restricted';
    let includeGeneral = membership.include_general;
    let categorySlugs: string[] | null = restricted
      ? [
          ...(includeGeneral ? ['general'] : []),
          ...membership.programs
            .filter((grant) => grant.program.active)
            .map((grant) => grant.program.slug),
        ]
      : null;
    if (scope.canonicalArea === 'educacion') {
      const inherited =
        explicitEducationCategories(membership) ??
        categoriesFromEducationSlugs(bundle.areaSlugs);
      const activePrograms = await this.prisma.business_programs.findMany({
        where: { business_area_id: membership.business_area_id, active: true },
        select: { id: true, slug: true },
      });
      const coversAll =
        inherited.length > 0 &&
        ['general', ...activePrograms.map((item) => item.slug)].every((slug) =>
          inherited.includes(slug),
        );
      if (!coversAll && inherited.length) {
        restricted = true;
        includeGeneral = inherited.includes('general');
        categorySlugs = inherited;
        categoryProgramIds = activePrograms
          .filter((program) => inherited.includes(program.slug))
          .map((program) => program.id);
      } else if (
        restricted &&
        !inherited.length &&
        includeIds.length > 0
      ) {
        // Solo líneas sueltas: categorías se derivan abajo de las líneas.
        categorySlugs = [];
        categoryProgramIds = [];
        includeGeneral = false;
      }
    } else if (restricted && (!categorySlugs || !categorySlugs.length)) {
      categorySlugs = ['__none__'];
    }

    const lineSelect = {
      id: true,
      program_id: true,
      program: { select: { slug: true } },
    } as const;
    const excludeFilter = excludeIds.length
      ? { id: { notIn: excludeIds } }
      : {};
    let resolvedLines: Array<{
      id: number;
      program_id: number | null;
      program: { slug: string } | null;
    }>;
    if (!restricted) {
      // Área completa (o completa menos exclusiones).
      resolvedLines = await this.prisma.whatsapp_lines.findMany({
        where: {
          business_area_id: membership.business_area_id,
          ...excludeFilter,
        },
        select: lineSelect,
      });
    } else {
      const lineOr = [
        ...(includeIds.length ? [{ id: { in: includeIds } }] : []),
        ...(categoryProgramIds.length
          ? [{ program_id: { in: categoryProgramIds } }]
          : []),
        ...(includeGeneral ? [{ program_id: null as number | null }] : []),
      ];
      resolvedLines = await this.prisma.whatsapp_lines.findMany({
        where: {
          business_area_id: membership.business_area_id,
          OR: lineOr.length ? lineOr : [{ id: -1 }],
          ...excludeFilter,
        },
        select: lineSelect,
      });
    }
    // Línea incluida = categoría incluida parcialmente: aporta su categoría
    // (y con ella sus contactos), pero no el resto de líneas de la categoría.
    const includedLines = resolvedLines.filter((line) =>
      includeIds.includes(line.id),
    );
    if (restricted) {
      if (!categorySlugs || categorySlugs.length === 0) {
        categorySlugs = [
          ...new Set(
            resolvedLines.map((line) => line.program?.slug ?? 'general'),
          ),
        ];
      } else if (includedLines.length) {
        categorySlugs = [
          ...new Set([
            ...categorySlugs,
            ...includedLines.map((line) => line.program?.slug ?? 'general'),
          ]),
        ];
      }
    }

    const exitCategorySlugs = (membership.category_exits ?? [])
      .map((row) => row.category)
      .filter((slug) => categorySlugs && !categorySlugs.includes(slug));
    const exitLines = exitCategorySlugs.length
      ? await this.prisma.whatsapp_lines.findMany({
          where: {
            business_area_id: membership.business_area_id,
            OR: [
              { program: { slug: { in: exitCategorySlugs } } },
              ...(exitCategorySlugs.includes('general') ? [{ program_id: null }] : []),
            ],
            ...excludeFilter,
          },
          select: { id: true },
        })
      : [];

    // Contactos: categorías marcadas + las de las líneas incluidas.
    const programIds = [
      ...new Set([
        ...categoryProgramIds,
        ...includedLines
          .map((line) => line.program_id)
          .filter((id): id is number => id != null),
      ]),
    ];

    // `mode` recorta contactos (por categoría). `lineMode` recorta la bandeja:
    // excluir o incluir líneas limita conversaciones sin tocar los contactos.
    const lineRestricted =
      restricted || includeIds.length > 0 || excludeIds.length > 0;

    return {
      roleSlug: membership.role_slug,
      scope: {
        businessAreaId: membership.business_area_id,
        canonicalArea: scope.canonicalArea,
        mode: (restricted ? 'restricted' : 'all') as 'all' | 'restricted',
        lineMode: (lineRestricted ? 'restricted' : 'all') as 'all' | 'restricted',
        programIds,
        lineIds: resolvedLines.map((l) => l.id),
        categorySlugs,
        segmentInclude: segmentInclude.length ? segmentInclude : null,
        segmentExclude,
        ...(exitCategorySlugs.length
          ? { exitCategorySlugs, exitLineIds: exitLines.map((l) => l.id) }
          : {}),
      },
    };
  }

  canAccessArea(
    user: { isMaster: boolean; area: BusinessArea; allowedAreas?: BusinessArea[] },
    area: unknown,
  ): boolean {
    if (user.isMaster) return isValidBusinessArea(area);
    const allowed = user.allowedAreas?.length
      ? user.allowedAreas
      : [user.area];
    return allowed.includes(normalizeArea(area));
  }

  getDevUser(): {
    id: number;
    email: string;
    area: BusinessArea;
    allowedAreas: BusinessArea[];
    roleSlug: 'coordinador';
    permissions: PermissionCode[];
    isMaster: boolean;
    isProvisioned: boolean;
    isBootstrapAdmin: boolean;
    mustChangePassword: boolean;
    canEditAiPrompt: boolean;
    canViewAuditLogs: boolean;
    canViewIntegration: boolean;
    canEditBusinessHours: boolean;
    canViewReports: boolean;
    canAssignConversations: boolean;
    canManageAttributes: boolean;
    canManageSegments: boolean;
    canViewConversationStats: boolean;
    canViewCampaignStats: boolean;
    canManageLeads: boolean;
  } {
    const area = normalizeArea(this.config.devArea);
    const permissions = permissionsForRole('coordinador');
    return {
      id: 0,
      email: 'dev@mali.pe',
      area,
      allowedAreas: [area],
      roleSlug: 'coordinador',
      permissions,
      isMaster: false,
      isProvisioned: true,
      isBootstrapAdmin: false,
      mustChangePassword: false,
      canEditAiPrompt: true,
      canViewAuditLogs: true,
      canViewIntegration: true,
      canEditBusinessHours: true,
      canViewReports: true,
      canAssignConversations: true,
      canManageAttributes: true,
      canManageSegments: true,
      canViewConversationStats: true,
      canViewCampaignStats: true,
      canManageLeads: true,
    };
  }
}
