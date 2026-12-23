import { Injectable, UnauthorizedException, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import * as bcrypt from 'bcryptjs';
import { AuditEvent } from '../audit/audit-events';
import { auditActor } from '../audit/audit-actor.util';
import { AuditLogService } from '../audit/audit-log.service';
import { AppConfigService } from '../config/app-config.service';
import {
  isValidBusinessArea,
  isValidMaliEmail,
  normalizeArea,
  normalizeEmail,
} from '../config/areas';
import { PrismaService } from '../prisma/prisma.service';
import { UserAreasService } from '../users/user-areas.service';
import type { BusinessAccessScope } from '../business-model/business-access.context';
import { keptChats } from '../business-model/kept-chats';
import type { AuthUser, JwtPayload } from './auth.types';
import {
  isRoleSlug,
  legacyFlagsFromPermissions,
  permissionsForRole,
  permissionsFromLegacyFlags,
  type PermissionCode,
  type RoleSlug,
} from './roles';
import {
  bootstrapAdminUserData,
  isBootstrapAdminEmail,
  newGoogleUserData,
  parseGoogleProfileNames,
} from './user-access.util';
import { perfStore } from '../perf/perf-store';

/** Misma ventana que el middleware last_seen de v1 (main). */
const LOGIN_LOG_SEEN_BUMP_MS = 60 * 1000;

@Injectable()
export class AuthService {
  /** Throttle in-memory del bump de last_seen_at por login_log. */
  private readonly loginLogBumpAt = new Map<number, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly userAreas: UserAreasService,
    private readonly config: AppConfigService,
    private readonly auditLog: AuditLogService,
  ) {}

  getDevUser(): AuthUser {
    return this.userAreas.getDevUser();
  }

  private extractAccessToken(req: Request): string {
    const cookieToken = req.cookies?.[this.config.authCookieName];
    const authHeader = req.headers.authorization;
    const bearer =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
    return (
      (typeof cookieToken === 'string' ? cookieToken.trim() : '') || bearer
    );
  }

  async resolveSession(
    req: Request,
  ): Promise<{ authenticated: boolean; user?: AuthUser }> {
    if (!this.config.requireAuth) {
      return { authenticated: true, user: this.getDevUser() };
    }

    const token = this.extractAccessToken(req);
    if (!token) {
      return { authenticated: false };
    }

    try {
      const payload = this.jwtService.verify<JwtPayload>(token);
      const user = await this.validateJwtPayload(payload);
      return { authenticated: true, user };
    } catch {
      return { authenticated: false };
    }
  }

  /** Cierra el login_log de la sesión si el token trae `lid` (no falla el logout). */
  async logoutFromRequest(req: Request): Promise<void> {
    const token = this.extractAccessToken(req);
    if (!token) return;
    try {
      const payload = this.jwtService.verify<JwtPayload>(token);
      if (payload.lid != null) {
        await this.closeLoginLog(payload.lid);
      }
    } catch {
      /* token inválido/expirado: igual se limpia la cookie en el controller */
    }
  }

  private async createLoginLog(
    userId: number,
    email: string,
  ): Promise<number | null> {
    try {
      const row = await this.prisma.login_logs.create({
        data: {
          user_id: userId,
          email,
          last_seen_at: new Date(),
        },
        select: { id: true },
      });
      return row.id;
    } catch {
      return null;
    }
  }

  private bumpLoginLogSeen(loginLogId: number | undefined): void {
    if (loginLogId == null || !this.config.requireAuth) return;
    const now = Date.now();
    const last = this.loginLogBumpAt.get(loginLogId) ?? 0;
    if (now - last < LOGIN_LOG_SEEN_BUMP_MS) return;
    this.loginLogBumpAt.set(loginLogId, now);
    void this.prisma.login_logs
      .updateMany({
        where: { id: loginLogId, logged_out_at: null },
        data: { last_seen_at: new Date() },
      })
      .catch(() => {
        /* no bloquear request */
      });
  }

  private async closeLoginLog(loginLogId: number): Promise<void> {
    try {
      await this.prisma.login_logs.updateMany({
        where: { id: loginLogId, logged_out_at: null },
        data: { logged_out_at: new Date() },
      });
      this.loginLogBumpAt.delete(loginLogId);
    } catch {
      /* no bloquear logout */
    }
  }

  async login(
    emailInput: unknown,
    passwordInput: unknown,
    clientIp?: string | null,
  ): Promise<{ accessToken: string; user: AuthUser }> {
    this.config.assertJwtSecret();

    const email = normalizeEmail(emailInput);
    const password = String(passwordInput ?? '');

    if (!email || !password) {
      throw new UnauthorizedException('Correo y contraseña son obligatorios');
    }
    if (!isValidMaliEmail(email)) {
      throw new UnauthorizedException('Usa un correo @mali.pe');
    }

    const user = await this.prisma.users.findUnique({ where: { email } });
    if (!user) {
      await this.auditLog.write({
        level: 'warn',
        event_type: AuditEvent.AUTH_LOGIN_FAILED,
        message: `Intento de login fallido: ${email}`,
        actor: { email, area: null },
        clientIp,
      });
      throw new UnauthorizedException('Credenciales incorrectas');
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      await this.auditLog.write({
        level: 'warn',
        event_type: AuditEvent.AUTH_LOGIN_FAILED,
        message: `Intento de login fallido: ${email}`,
        actor: { userId: user.id, email: user.email, area: user.area },
        clientIp,
      });
      throw new UnauthorizedException('Credenciales incorrectas');
    }

    const loginLogId = await this.createLoginLog(user.id, user.email);
    const authUser = await this.buildAuthUser(user, user.area);
    if (loginLogId != null) authUser.loginLogId = loginLogId;
    const accessToken = await this.signToken(authUser);
    await this.auditLog.write({
      event_type: AuditEvent.AUTH_LOGIN,
      message: `Login: ${authUser.email}`,
      actor: auditActor(authUser),
      clientIp,
      meta: { login_log_id: loginLogId },
    });
    return { accessToken, user: authUser };
  }

  async validateGoogleProfile(profile: {
    id: string;
    emails?: { value: string }[];
    displayName?: string;
    name?: { givenName?: string; familyName?: string };
    photos?: { value: string }[];
    _json?: { hd?: string; given_name?: string; family_name?: string; name?: string };
  }): Promise<{
    id: number;
    email: string;
    area: string;
    is_master: boolean;
    is_provisioned: boolean;
    must_change_password: boolean;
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
    picture?: string;
  }> {
    this.config.assertJwtSecret();

    const email = normalizeEmail(profile.emails?.[0]?.value);
    const hd = profile._json?.hd;
    const allowedDomain = this.config.allowedDomain;

    if (!email || !email.endsWith(`@${allowedDomain}`)) {
      throw new ForbiddenException(`Solo cuentas @${allowedDomain}`);
    }
    // hd puede omitirse en algunos tokens; si viene, debe coincidir con Workspace
    if (hd && hd !== allowedDomain) {
      throw new ForbiddenException(`Solo cuentas @${allowedDomain}`);
    }

    const isBootstrap = isBootstrapAdminEmail(
      this.config.bootstrapAdminEmail,
      email,
    );
    const picture = profile.photos?.[0]?.value?.trim() || undefined;
    const profileData = {
      ...parseGoogleProfileNames(profile),
      google_picture_url: picture ?? null,
    };
    const existing = await this.prisma.users.findUnique({ where: { email } });

    if (existing) {
      const updated = await this.prisma.users.update({
        where: { email },
        data: {
          ...profileData,
          ...(isBootstrap ? bootstrapAdminUserData() : {}),
        },
      });
      return { ...updated, picture };
    }

    const passwordHash = await bcrypt.hash(
      `google-oauth-${profile.id}-${Date.now()}`,
      10,
    );

    const created = await this.prisma.users.create({
      data: {
        email,
        ...newGoogleUserData(passwordHash),
        ...profileData,
        ...(isBootstrap ? bootstrapAdminUserData() : {}),
      },
    });
    return { ...created, picture };
  }

  async loginWithGoogle(
    row: {
      id: number;
      email: string;
      area: string;
      is_master: boolean;
      is_provisioned: boolean;
      must_change_password: boolean;
      can_edit_ai_prompt: boolean;
      can_view_audit_logs: boolean;
      can_view_integration: boolean;
      can_edit_business_hours: boolean;
      can_view_reports: boolean;
      can_assign_conversations?: boolean;
      can_manage_attributes?: boolean;
      can_manage_segments?: boolean;
      can_view_conversation_stats?: boolean;
      can_view_campaign_stats?: boolean;
      can_manage_leads?: boolean;
      picture?: string;
    },
    clientIp?: string | null,
  ): Promise<{ accessToken: string; user: AuthUser }> {
    const loginLogId = await this.createLoginLog(row.id, row.email);
    const authUser = await this.buildAuthUser(row, row.area, row.picture);
    if (loginLogId != null) authUser.loginLogId = loginLogId;
    const accessToken = await this.signToken(authUser);
    await this.auditLog.write({
      event_type: AuditEvent.AUTH_LOGIN,
      message: `Login Google: ${authUser.email}`,
      actor: auditActor(authUser),
      clientIp,
      meta: { login_log_id: loginLogId },
    });
    return { accessToken, user: authUser };
  }

  async loginForLocalDev(emailInput: unknown, clientIp?: string | null) {
    const user = await this.prisma.users.findUnique({
      where: { email: normalizeEmail(emailInput) },
    });
    if (!this.config.localDevAuth || !user) {
      throw new NotFoundException('Usuario no encontrado');
    }
    return this.loginWithGoogle(user, clientIp);
  }

  signAccessToken(user: AuthUser): string {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      area: user.area,
      ...(user.picture ? { picture: user.picture } : {}),
      ...(user.loginLogId != null ? { lid: user.loginLogId } : {}),
    };
    return this.jwtService.sign(payload);
  }

  async validateJwtPayload(
    payload: JwtPayload,
    req?: Request,
  ): Promise<AuthUser> {
    const t0 = Date.now();
    const user = await this.prisma.users.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        area: true,
        role_slug: true,
        is_master: true,
        is_provisioned: true,
        must_change_password: true,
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
      },
    });
    if (!user) {
      throw new UnauthorizedException('Usuario no encontrado');
    }

    const authUser = await this.buildAuthUser(
      user,
      payload.area,
      payload.picture,
    );
    if (payload.lid != null) authUser.loginLogId = payload.lid;
    this.bumpLoginLogSeen(authUser.loginLogId);
    const authDurationMs = Date.now() - t0;
    perfStore.record('auth', authDurationMs);
    if (req) {
      (req as Request & { perfAuthMs?: number }).perfAuthMs = authDurationMs;
    }
    return authUser;
  }

  async switchArea(
    user: AuthUser,
    areaInput: string,
    clientIp?: string | null,
  ): Promise<{ accessToken: string; user: AuthUser }> {
    const area = normalizeArea(areaInput);
    if (!isValidBusinessArea(area)) {
      throw new BadRequestException('Área no válida');
    }
    if (!this.userAreas.canAccessArea(user, area)) {
      throw new ForbiddenException('No tienes acceso a esa área');
    }

    if (user.isMaster) {
      await this.prisma.users.update({
        where: { id: user.id },
        data: { area },
      });
    }

    const authUser = await this.buildAuthUser(
      await this.prisma.users.findUniqueOrThrow({ where: { id: user.id } }),
      area,
      user.picture,
    );
    if (user.loginLogId != null) authUser.loginLogId = user.loginLogId;
    const accessToken = await this.signToken(authUser);

    await this.auditLog.write({
      event_type: AuditEvent.ADMIN_SWITCH_AREA,
      message: `Cambió el área de trabajo a ${area}`,
      actor: auditActor(user),
      clientIp,
      meta: { new_area: area },
    });

    return { accessToken, user: authUser };
  }

  async changePassword(
    user: AuthUser,
    input: {
      current_password: string;
      new_password: string;
      confirm_password: string;
    },
    clientIp?: string | null,
  ): Promise<{ accessToken: string; user: AuthUser }> {
    if (!user.mustChangePassword) {
      throw new BadRequestException(
        'No es necesario cambiar la contraseña en este momento',
      );
    }

    const currentPassword = String(input.current_password || '');
    const newPassword = String(input.new_password || '');
    const confirm = String(input.confirm_password || '');

    if (!currentPassword || !newPassword || !confirm) {
      throw new BadRequestException('Completa todos los campos');
    }
    if (newPassword.length < 6) {
      throw new BadRequestException(
        'La nueva contraseña debe tener al menos 6 caracteres',
      );
    }
    if (newPassword !== confirm) {
      throw new BadRequestException(
        'La nueva contraseña y la confirmación no coinciden',
      );
    }
    if (newPassword === currentPassword) {
      throw new BadRequestException(
        'La nueva contraseña debe ser distinta a la actual',
      );
    }

    const row = await this.prisma.users.findUnique({ where: { id: user.id } });
    if (!row) {
      throw new UnauthorizedException('Usuario no encontrado');
    }

    const ok = await bcrypt.compare(currentPassword, row.password_hash);
    if (!ok) {
      throw new BadRequestException('La contraseña actual no es correcta');
    }

    const hash = await bcrypt.hash(newPassword, 10);
    const updated = await this.prisma.users.update({
      where: { id: user.id },
      data: { password_hash: hash, must_change_password: false },
    });

    await this.auditLog.write({
      event_type: AuditEvent.AUTH_PASSWORD_CHANGE,
      message: `Contraseña cambiada: ${updated.email}`,
      actor: {
        userId: updated.id,
        email: updated.email,
        area: user.area,
      },
      clientIp,
    });

    const authUser = await this.buildAuthUser(updated, user.area);
    if (user.loginLogId != null) authUser.loginLogId = user.loginLogId;
    const accessToken = await this.signToken(authUser);
    return { accessToken, user: authUser };
  }

  private async signToken(user: AuthUser): Promise<string> {
    return this.signAccessToken(user);
  }

  private async buildAuthUser(
    row: {
      id: number;
      email: string;
      area: string;
      role_slug?: string | null;
      is_master: boolean;
      is_provisioned: boolean;
      must_change_password: boolean;
      can_edit_ai_prompt: boolean;
      can_view_audit_logs: boolean;
      can_view_integration: boolean;
      can_edit_business_hours: boolean;
      can_view_reports: boolean;
      can_assign_conversations?: boolean;
      can_manage_attributes?: boolean;
      can_manage_segments?: boolean;
      can_view_conversation_stats?: boolean;
      can_manage_leads?: boolean;
      can_view_campaign_stats?: boolean;
    },
    sessionArea: unknown,
    picture?: string,
  ): Promise<AuthUser> {
    const primaryArea = normalizeArea(row.area);
    const isBootstrapAdmin = isBootstrapAdminEmail(
      this.config.bootstrapAdminEmail,
      row.email,
    );
    let isMaster = Boolean(row.is_master);
    let isProvisioned = Boolean(row.is_provisioned);

    if (isBootstrapAdmin) {
      isMaster = true;
      isProvisioned = true;
    }

    let allowedAreas: AuthUser['allowedAreas'] = [];
    let area = primaryArea;
    let access: { roleSlug: string; scope: BusinessAccessScope } | undefined;

    if (isProvisioned) {
      const resolved = await this.userAreas.resolveProvisionedAccess({
        userId: row.id,
        primaryArea,
        isMaster,
        sessionArea,
      });
      allowedAreas = resolved.allowedAreas;
      area = resolved.area;
      access = resolved.access
        ? {
            roleSlug: resolved.access.roleSlug,
            scope:
              resolved.access.scope.canonicalArea === 'educacion'
                ? {
                    ...resolved.access.scope,
                    ...(resolved.access.roleSlug === 'asesor_comercial' ? { ownUserId: row.id } : {}),
                    ...await keptChats(this.prisma, row.id, resolved.access.scope),
                  }
                : resolved.access.scope,
          }
        : undefined;
    }

    const selectedRole = access?.roleSlug ?? row.role_slug;
    const roleSlug: RoleSlug | null = isRoleSlug(selectedRole) ? selectedRole : null;

    let permissions: PermissionCode[];
    if (isBootstrapAdmin || isMaster || roleSlug === 'master') {
      permissions = permissionsForRole('master');
    } else if (roleSlug) {
      permissions = permissionsForRole(roleSlug);
    } else {
      permissions = permissionsFromLegacyFlags({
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
      });
    }

    const legacy = legacyFlagsFromPermissions(permissions);

    return {
      id: row.id,
      email: row.email,
      area,
      allowedAreas,
      businessAccess: access?.scope,
      roleSlug: isMaster || isBootstrapAdmin ? 'master' : roleSlug,
      permissions,
      isMaster,
      isProvisioned,
      isBootstrapAdmin,
      mustChangePassword: Boolean(row.must_change_password),
      canEditAiPrompt: legacy.can_edit_ai_prompt,
      canViewAuditLogs: legacy.can_view_audit_logs,
      canViewIntegration: legacy.can_view_integration,
      canEditBusinessHours: legacy.can_edit_business_hours,
      canViewReports: legacy.can_view_reports,
      canAssignConversations: legacy.can_assign_conversations,
      canManageAttributes: legacy.can_manage_attributes,
      canManageSegments: legacy.can_manage_segments,
      canViewConversationStats: legacy.can_view_conversation_stats,
      canViewCampaignStats: legacy.can_view_campaign_stats,
      canManageLeads: legacy.can_manage_leads,
      ...(picture ? { picture } : {}),
    };
  }
}
