import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfigService } from '../config/app-config.service';
import { readClientIp } from '../audit/audit-log.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { SwitchAreaDto } from './dto/switch-area.dto';
import { GoogleAuthGuard } from './guards/google-auth.guard';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import {
  MetaSettingsService,
  type AreaLineInfo,
} from '../meta-settings/meta-settings.service';
import { UserAreasService } from '../users/user-areas.service';
import { AuthService } from './auth.service';
import type { ApiResponse, AuthUser } from './auth.types';
import { ProvisionedGuard } from './guards/provisioned.guard';

@Controller()
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: AppConfigService,
    private readonly metaSettings: MetaSettingsService,
    private readonly userAreas: UserAreasService,
  ) {}

  @Post('auth/login')
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
  ): Promise<ApiResponse<{ accessToken: string; user: AuthUser }>> {
    if (!this.config.requireAuth) {
      const user = this.authService.getDevUser();
      return {
        ok: true,
        data: { accessToken: 'dev', user },
      };
    }

    const result = await this.authService.login(
      body.email,
      body.password,
      readClientIp(req),
    );
    return { ok: true, data: result };
  }

  @Get('auth/config')
  authConfig(): ApiResponse<{ googleEnabled: boolean }> {
    return {
      ok: true,
      data: { googleEnabled: this.config.googleAuthEnabled },
    };
  }

  @Get('auth/session')
  async session(
    @Req() req: Request,
  ): Promise<ApiResponse<{ authenticated: boolean; user?: AuthUser }>> {
    const data = await this.authService.resolveSession(req);
    return { ok: true, data };
  }

  @Get('auth/google')
  @UseGuards(GoogleAuthGuard)
  googleAuth() {
    return;
  }

  @Get('auth/google/callback')
  @UseGuards(GoogleAuthGuard)
  async googleCallback(
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const row = req.user as {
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
    } | null;
    if (!row) {
      return;
    }
    if (res.headersSent) {
      return;
    }

    const { accessToken, user } = await this.authService.loginWithGoogle(
      row,
      readClientIp(req),
    );

    res.cookie(this.config.authCookieName, accessToken, {
      ...this.config.authCookieOptions(),
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    const target = user.mustChangePassword
      ? `${this.config.appBaseUrl}/account/change-password`
      : `${this.config.appBaseUrl}/conversations`;
    res.redirect(target);
  }

  /** Local: entra como el usuario indicado, sin Google. 404 fuera de local. */
  @Get('auth/dev-login')
  async devLogin(
    @Query('email') email: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    if (!this.config.localDevAuth) throw new NotFoundException();
    const { accessToken } = await this.authService.loginForLocalDev(
      email,
      readClientIp(req),
    );
    res.cookie(this.config.authCookieName, accessToken, {
      ...this.config.authCookieOptions(),
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.redirect(`${this.config.appBaseUrl}/conversations`);
  }

  @Post('auth/logout')
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResponse<{ ok: true }>> {
    await this.authService.logoutFromRequest(req);
    res.clearCookie(this.config.authCookieName, this.config.authCookieOptions());
    return { ok: true, data: { ok: true } };
  }

  @Post('auth/change-password')
  @UseGuards(JwtAuthGuard)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() body: ChangePasswordDto,
    @Req() req: Request,
  ): Promise<ApiResponse<{ accessToken: string; user: AuthUser }>> {
    const data = await this.authService.changePassword(
      user,
      body,
      readClientIp(req),
    );
    return { ok: true, data };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthUser): ApiResponse<AuthUser> {
    return { ok: true, data: user };
  }

  /** Catálogo de categorías del área actual (sin exigir permiso de inbox). */
  @Get('me/categories')
  @UseGuards(JwtAuthGuard, ProvisionedGuard)
  async meCategories(
    @CurrentUser() user: AuthUser,
  ): Promise<ApiResponse<Array<{ slug: string; label: string }>>> {
    const data = await this.userAreas.listEducationCategories(user);
    return { ok: true, data };
  }

  @Get('account/area-lines')
  @UseGuards(JwtAuthGuard)
  async areaLines(
    @CurrentUser() user: AuthUser,
  ): Promise<ApiResponse<AreaLineInfo[]>> {
    const areas =
      user.allowedAreas.length > 0 ? user.allowedAreas : [user.area];
    const data = await this.metaSettings.listAreaLines(areas);
    return { ok: true, data };
  }

  @Post('account/switch-area')
  @UseGuards(JwtAuthGuard)
  async switchArea(
    @CurrentUser() user: AuthUser,
    @Body() body: SwitchAreaDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResponse<{ user: AuthUser }>> {
    const { accessToken, user: nextUser } = await this.authService.switchArea(
      user,
      body.area,
      readClientIp(req),
    );
    res.cookie(this.config.authCookieName, accessToken, {
      ...this.config.authCookieOptions(),
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    return { ok: true, data: { user: nextUser } };
  }

  /**
   * Redirect URI registrada en TikTok Marketing API.
   * Por ahora solo confirma recepción del auth_code; el intercambio por token se hará luego.
   */
  @Get('auth/tiktok/callback')
  tiktokOAuthCallback(
    @Query('auth_code') authCode: string | undefined,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Res() res: Response,
  ): void {
    const value = String(authCode || code || '').trim();
    res
      .status(200)
      .type('html')
      .send(
        `<!doctype html><html><body style="font-family:sans-serif;padding:2rem">
<h1>TikTok OAuth</h1>
<p>${
          value
            ? 'Código recibido. Guárdalo y complétalo en Admin / env cuando el flujo de token esté listo.'
            : 'Sin auth_code en la URL.'
        }</p>
<p style="color:#666;font-size:12px">state=${state || '—'}</p>
</body></html>`,
      );
  }
}
