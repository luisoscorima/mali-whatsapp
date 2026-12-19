import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as bcrypt from 'bcryptjs';
import type { AuthUser } from '../auth/auth.types';
import {
  isRoleSlug,
  legacyFlagsFromPermissions,
  permissionsForRole,
  type RoleSlug,
} from '../auth/roles';
import { AuditEvent } from '../audit/audit-events';
import { AuditLogService } from '../audit/audit-log.service';
import {
  canonicalBusinessArea,
  isValidMaliEmail,
  normalizeArea,
  normalizeEmail,
} from '../config/areas';
import { PrismaService } from '../prisma/prisma.service';
import {
  categoriesFromEducationSlugs,
  explicitEducationCategories,
  UserAreasService,
} from '../users/user-areas.service';
import { formatAdvisorLabel } from '../users/advisor-label.util';
import type {
  AdminOnlineUsersResult,
  AdminUserDetail,
  AdminUserListItem,
} from './admin.types';
import type { CreateAdminUserDto, UpdateAdminUserDto } from './dto/admin.dto';

/** Misma ventana que login_logs / middleware last_seen (legacy). */
const ONLINE_USER_IDLE_MINUTES = 5;

function mapUserRow(row: {
  id: number;
  email: string;
  google_picture_url: string | null;
  area: string;
  role_slug: string | null;
  is_master: boolean;
  must_change_password: boolean;
  created_at: Date;
  can_edit_ai_prompt: boolean;
  can_view_audit_logs: boolean;
  can_view_integration: boolean;
  can_edit_business_hours: boolean;
  can_view_reports: boolean;
  can_assign_conversations: boolean;
  can_manage_attributes: boolean;
  can_manage_segments: boolean;
  can_view_conversation_stats: boolean;
  can_view_campaign_stats: boolean;
  can_manage_leads: boolean;
}): Omit<AdminUserListItem, 'extra_areas' | 'categories'> {
  return {
    id: row.id,
    email: row.email,
    picture: row.google_picture_url,
    area: row.area,
    role_slug: row.role_slug,
    is_master: row.is_master,
    must_change_password: row.must_change_password,
    created_at: row.created_at.toISOString(),
    can_edit_ai_prompt: row.can_edit_ai_prompt,
    can_view_audit_logs: row.can_view_audit_logs,
    can_view_integration: row.can_view_integration,
    can_edit_business_hours: row.can_edit_business_hours,
    can_view_reports: row.can_view_reports,
    can_assign_conversations: row.can_assign_conversations,
    can_manage_attributes: row.can_manage_attributes,
    can_manage_segments: row.can_manage_segments,
    can_view_conversation_stats: row.can_view_conversation_stats,
    can_view_campaign_stats: row.can_view_campaign_stats,
    can_manage_leads: row.can_manage_leads,
  };
}

function resolveRoleAndFlags(input: {
  is_master?: boolean;
  role_slug?: string | null;
  can_edit_ai_prompt?: boolean;
  can_view_audit_logs?: boolean;
  can_view_integration?: boolean;
  can_edit_business_hours?: boolean;
  can_view_reports?: boolean;
  can_assign_conversations?: boolean;
  can_manage_attributes?: boolean;
  can_manage_segments?: boolean;
  can_view_conversation_stats?: boolean;
  can_view_campaign_stats?: boolean;
  can_manage_leads?: boolean;
}): {
  role_slug: string | null;
  is_master: boolean;
  flags: ReturnType<typeof legacyFlagsFromPermissions>;
} {
  const isMaster = Boolean(input.is_master);
  if (isMaster) {
    return {
      role_slug: 'master',
      is_master: true,
      flags: legacyFlagsFromPermissions(permissionsForRole('master')),
    };
  }
  if (isRoleSlug(input.role_slug)) {
    const role = input.role_slug as RoleSlug;
    return {
      role_slug: role,
      is_master: role === 'master',
      flags: legacyFlagsFromPermissions(permissionsForRole(role)),
    };
  }
  return {
    role_slug: null,
    is_master: false,
    flags: {
      can_edit_ai_prompt: Boolean(input.can_edit_ai_prompt),
      can_view_audit_logs: Boolean(input.can_view_audit_logs),
      can_view_integration: Boolean(input.can_view_integration),
      can_edit_business_hours: Boolean(input.can_edit_business_hours),
      can_view_reports: Boolean(input.can_view_reports),
      can_assign_conversations: Boolean(input.can_assign_conversations),
      can_manage_attributes: Boolean(input.can_manage_attributes),
      can_manage_segments: Boolean(input.can_manage_segments),
      can_view_conversation_stats: Boolean(input.can_view_conversation_stats),
      can_view_campaign_stats: Boolean(input.can_view_campaign_stats),
      can_manage_leads: Boolean(input.can_manage_leads),
    },
  };
}

const USER_SELECT = {
  id: true,
  email: true,
  google_picture_url: true,
  area: true,
  role_slug: true,
  is_master: true,
  must_change_password: true,
  created_at: true,
  can_edit_ai_prompt: true,
  can_view_audit_logs: true,
  can_view_integration: true,
  can_edit_business_hours: true,
  can_view_reports: true,
  can_assign_conversations: true,
  can_manage_attributes: true,
  can_manage_segments: true,
  can_view_conversation_stats: true,
  can_view_campaign_stats: true,
  can_manage_leads: true,
} as const;

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userAreas: UserAreasService,
    private readonly auditLog: AuditLogService,
    private readonly events: EventEmitter2,
  ) {}

  async listOnlineUsers(): Promise<AdminOnlineUsersResult> {
    const rows = await this.prisma.$queryRaw<{ email: string }[]>`
      SELECT email
      FROM login_logs
      WHERE logged_out_at IS NULL
        AND COALESCE(last_seen_at, logged_at) >= NOW() - (${ONLINE_USER_IDLE_MINUTES}::int * INTERVAL '1 minute')
      GROUP BY email
      ORDER BY email ASC
    `;
    return {
      users: rows,
      idle_minutes: ONLINE_USER_IDLE_MINUTES,
    };
  }

  async list(): Promise<AdminUserListItem[]> {
    const rows = await this.prisma.users.findMany({
      orderBy: { email: 'asc' },
      select: {
        ...USER_SELECT,
        business_area: { select: { slug: true } },
        user_areas: { orderBy: { area: 'asc' }, select: { area: true } },
        memberships: {
          where: { active: true, business_area: { active: true } },
          select: {
            business_area_id: true,
            business_area: { select: { slug: true } },
            access_mode: true,
            include_general: true,
            programs: { select: { program: { select: { slug: true, active: true } } } },
            lines: {
              select: {
                line_id: true,
                line: {
                  select: { business_area_id: true, program: { select: { slug: true } } },
                },
              },
            },
            line_exclusions: { select: { line_id: true } },
          },
        },
      },
    });
    return rows.map((row) => {
      const marked = [row.area, ...row.user_areas.map(({ area }) => area)]
        .map(normalizeArea)
        .filter(Boolean);
      const areas = new Set([row.business_area.slug, ...marked.map(canonicalBusinessArea)]);
      if (!row.is_master) {
        for (const membership of row.memberships) areas.add(membership.business_area.slug);
      }
      const education = areas.has('educacion')
        ? row.memberships.find(({ business_area }) => business_area.slug === 'educacion') ?? null
        : null;
      const categories = new Set(
        explicitEducationCategories(education) ?? categoriesFromEducationSlugs(marked),
      );
      if (education) {
        const excluded = new Set(education.line_exclusions.map(({ line_id }) => line_id));
        for (const { line_id, line } of education.lines) {
          if (line.business_area_id === education.business_area_id && !excluded.has(line_id)) {
            categories.add(line.program?.slug ?? 'general');
          }
        }
      }
      areas.delete(row.business_area.slug);
      return { ...mapUserRow(row), extra_areas: [...areas], categories: [...categories] };
    });
  }

  /** Personas para MALI ONE > CRM Educación: rol, equipo y acceso en Educación. ONE autoriza con esta copia. */
  async educationDirectory() {
    const [users, rows] = await Promise.all([
      this.list(),
      this.prisma.users.findMany({
        select: {
          id: true,
          first_name: true,
          last_name: true,
          is_provisioned: true,
          memberships: {
            where: { active: true, business_area: { slug: 'educacion', active: true } },
            select: {
              role_slug: true,
              lines: { select: { line: { select: { label: true } } } },
              line_exclusions: { select: { line: { select: { label: true } } } },
              category_exits: { select: { category: true } },
            },
          },
        },
      }),
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    return users.flatMap((user) => {
      const row = byId.get(user.id);
      const membership = row?.memberships[0];
      // CRM Educación de ONE: solo quien tiene Educación (y los master de TI); PAM, Patronato y demás áreas no entran.
      if (!row || (!membership && !user.is_master)) return [];
      const role = user.is_master ? 'master' : membership?.role_slug ?? user.role_slug;
      return [{
        id: user.id,
        email: user.email.toLowerCase(),
        name: formatAdvisorLabel({ ...row, email: user.email }),
        // Sin acceso concedido en mali-whatsapp tampoco hay rol.
        role: row.is_provisioned || user.is_master ? role : null,
        area: user.area,
        extra_areas: user.extra_areas,
        categories: user.categories,
        include_lines: membership?.lines.map(({ line }) => line.label) ?? [],
        exclude_lines: membership?.line_exclusions.map(({ line }) => line.label) ?? [],
        // Equipos que dejó: termina lo que tiene en curso, no recibe nada nuevo de ahí.
        exit_categories: membership?.category_exits.map(({ category }) => category) ?? [],
        editable: Boolean(membership) && !user.is_master,
      }];
    });
  }

  /** MALI ONE mueve a alguien de Educación de rol o de equipo (CA o EP). General y zonas no cambian. */
  async updateFromOne(id: number, input: {
    role_slug?: string;
    team?: 'ca' | 'ep';
    actor_email: string;
  }) {
    const directory = await this.educationDirectory();
    const actor = directory.find(
      (user) => user.email === normalizeEmail(input.actor_email),
    );
    if (!actor || !['coordinador', 'master'].includes(actor.role ?? '')) {
      throw new ForbiddenException('Solo coordinación cambia roles y equipos');
    }
    const target = directory.find((user) => user.id === id);
    if (!target) throw new NotFoundException('Usuario no encontrado');
    if (!target.editable) {
      throw new ForbiddenException('Este usuario se administra en mali-whatsapp');
    }
    if (actor.id === id) throw new ForbiddenException('No puedes cambiar tu propio rol o equipo');
    if (input.role_slug === 'master') throw new ForbiddenException('El rol Master se da en mali-whatsapp');
    const current = await this.getById(id);
    await this.update({ id: actor.id, email: actor.email, area: actor.area } as AuthUser, id, {
      area: current.area,
      extra_areas: current.extra_areas,
      role_slug: input.role_slug ?? target.role,
      categories: input.team
        ? [...current.categories.filter((slug) => slug !== 'ca' && slug !== 'ep'), input.team]
        : undefined,
    } as UpdateAdminUserDto);
    return (await this.educationDirectory()).find((user) => user.id === id);
  }

  async getById(id: number): Promise<AdminUserDetail> {
    const row = await this.prisma.users.findUnique({
      where: { id },
      select: USER_SELECT,
    });
    if (!row) throw new NotFoundException('Usuario no encontrado');
    const placement = await this.userAreas.presentForAdmin(id, row.area);
    const overlays = placement.overlays ?? {
      includeLineIds: [],
      excludeLineIds: [],
      includeSegmentIds: [],
      excludeSegmentIds: [],
    };
    return {
      ...mapUserRow(row),
      area: placement.primary,
      extra_areas: placement.extras,
      categories: placement.categories ?? [],
      include_line_ids: overlays.includeLineIds,
      exclude_line_ids: overlays.excludeLineIds,
      include_segment_ids: overlays.includeSegmentIds,
      exclude_segment_ids: overlays.excludeSegmentIds,
    };
  }

  async create(
    dto: CreateAdminUserDto,
    actor?: AuthUser,
  ): Promise<AdminUserDetail> {
    const email = normalizeEmail(dto.email);
    if (!isValidMaliEmail(email)) {
      throw new BadRequestException('Correo invalido (debe ser @mali.pe)');
    }
    const overlays = this.userAreas.normalizeOverlays({
      includeLineIds: dto.include_line_ids,
      excludeLineIds: dto.exclude_line_ids,
      includeSegmentIds: dto.include_segment_ids,
      excludeSegmentIds: dto.exclude_segment_ids,
    });
    const placement = {
      ...this.userAreas.resolvePlacement(dto.area, dto.extra_areas, dto.categories, {
        allowEmptyCategories: overlays.includeLineIds.length > 0,
      }),
      overlays,
    };
    const area = placement.primary;

    const resolved = resolveRoleAndFlags(dto);
    const hash = await bcrypt.hash(
      dto.password?.trim()
        ? dto.password
        : `google-provisioned-${email}-${Date.now()}`,
      10,
    );
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const user = await tx.users.create({
          data: {
            email,
            password_hash: hash,
            area,
            role_slug: resolved.role_slug,
            is_master: resolved.is_master,
            is_provisioned: true,
            must_change_password: false,
            ...resolved.flags,
          },
          select: { id: true },
        });
        await this.userAreas.replaceExtraAreasForUser(tx, user.id, placement);
        return user;
      });
      await this.auditLog.write({
        event_type: AuditEvent.ADMIN_USER_CREATED,
        message: `Usuario creado: ${email}`,
        actor: actor
          ? { userId: actor.id, email: actor.email, area: actor.area }
          : undefined,
        meta: {
          user_id: created.id,
          email,
          area,
          role_slug: resolved.role_slug,
          is_master: resolved.is_master,
        },
      });
      return this.getById(created.id);
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002'
      ) {
        throw new ConflictException('Ese correo ya existe');
      }
      throw error;
    }
  }

  async update(
    actor: AuthUser,
    id: number,
    dto: UpdateAdminUserDto,
  ): Promise<AdminUserDetail> {
    if (dto.password && dto.password.length < 6) {
      throw new BadRequestException(
        'La contraseña debe tener al menos 6 caracteres',
      );
    }

    const resolved = resolveRoleAndFlags(dto);
    const passwordHash = dto.password
      ? await bcrypt.hash(dto.password, 10)
      : undefined;

    const { email, area } = await this.prisma.$transaction(async (tx) => {
      // Serializa las ediciones antes de leer las listas que el PATCH conserva.
      const [existing] = await tx.$queryRaw<{ email: string }[]>`
        SELECT email FROM users WHERE id = ${id} FOR UPDATE
      `;
      if (!existing) throw new NotFoundException('Usuario no encontrado');

      const { overlays, categories } = await this.userAreas.accessForUpdate(tx, id, {
        includeLineIds: dto.include_line_ids,
        excludeLineIds: dto.exclude_line_ids,
        includeSegmentIds: dto.include_segment_ids,
        excludeSegmentIds: dto.exclude_segment_ids,
      }, dto.categories);
      const placement = {
        ...this.userAreas.resolvePlacement(dto.area, dto.extra_areas, categories, {
          allowEmptyCategories: overlays.includeLineIds.length > 0,
        }),
        overlays,
      };
      await tx.users.update({
        where: { id },
        data: {
          area: placement.primary,
          role_slug: resolved.role_slug,
          is_master: resolved.is_master,
          is_provisioned: true,
          must_change_password: false,
          password_hash: passwordHash,
          ...resolved.flags,
        },
      });
      await this.userAreas.replaceExtraAreasForUser(tx, id, placement);
      return { email: existing.email, area: placement.primary };
    });

    this.events.emit('user.access.changed', id);
    await this.auditLog.write({
      event_type: AuditEvent.ADMIN_USER_UPDATED,
      message: `Usuario actualizado: ${email}`,
      actor: { userId: actor.id, email: actor.email, area: actor.area },
      meta: {
        user_id: id,
        email,
        area,
        role_slug: resolved.role_slug,
        is_master: resolved.is_master,
      },
    });

    return this.getById(id);
  }

  async remove(actor: AuthUser, id: number): Promise<void> {
    if (actor.id === id) {
      throw new ForbiddenException('No puedes eliminar tu propio usuario');
    }
    const existing = await this.prisma.users.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Usuario no encontrado');
    await this.prisma.users.delete({ where: { id } });
    this.events.emit('user.access.changed', id);
    await this.auditLog.write({
      event_type: AuditEvent.ADMIN_USER_DELETED,
      message: `Usuario eliminado: ${existing.email}`,
      actor: { userId: actor.id, email: actor.email, area: actor.area },
      meta: { user_id: id, email: existing.email },
    });
  }
}
