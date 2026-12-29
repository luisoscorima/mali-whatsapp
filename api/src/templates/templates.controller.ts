import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ProvisionedGuard } from '../auth/guards/provisioned.guard';
import type { ApiResponse, AuthUser } from '../auth/auth.types';
import {
  assertCanCreateTemplates,
  assertCanListTemplates,
  assertCanSendTemplatesFromChat,
  assertPermission,
} from '../auth/permission.util';
import { PERMISSION } from '../auth/roles';
import {
  CreateTemplateDto,
  UpdateTemplateDto,
  UpdateTemplateFlagsDto,
  ValidateTemplateDto,
} from './dto/template.dto';
import { TemplatesService } from './templates.service';
import type {
  TemplateAccount,
  TemplateCreateResult,
  TemplateDefinition,
  TemplateDetail,
  TemplateListItem,
  SendableTemplateListItem,
  TemplateSyncResult,
  TemplateValidateResult,
} from './templates.types';
import type { TemplateSummary } from './template-analytics.util';

@Controller('templates')
@UseGuards(JwtAuthGuard, ProvisionedGuard)
export class TemplatesController {
  constructor(private readonly templatesService: TemplatesService) {}

  @Get('sendable')
  async sendable(
    @CurrentUser() user: AuthUser,
    @Query('conversationId') conversationIdRaw?: string,
    @Query('whatsappLineId') whatsappLineIdRaw?: string,
  ): Promise<ApiResponse<SendableTemplateListItem[]>> {
    assertCanSendTemplatesFromChat(user);
    const conversationId = Number(conversationIdRaw);
    const whatsappLineId = Number(whatsappLineIdRaw);
    const data = await this.templatesService.listSendable(user.area, {
      conversationId:
        Number.isInteger(conversationId) && conversationId > 0
          ? conversationId
          : null,
      whatsappLineId:
        Number.isInteger(whatsappLineId) && whatsappLineId > 0
          ? whatsappLineId
          : null,
    });
    return { ok: true, data };
  }

  @Get('sendable/:id/definition')
  async sendableDefinition(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<TemplateDefinition>> {
    assertCanSendTemplatesFromChat(user);
    const data = await this.templatesService.getSendableDefinition(
      user.area,
      id,
    );
    return { ok: true, data };
  }

  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query('whatsappLineId') whatsappLineIdRaw?: string,
  ): Promise<ApiResponse<TemplateListItem[]>> {
    assertCanListTemplates(user);
    const whatsappLineId = Number(whatsappLineIdRaw);
    const data = await this.templatesService.list(user.area, {
      whatsappLineId:
        Number.isInteger(whatsappLineId) && whatsappLineId > 0
          ? whatsappLineId
          : null,
    });
    return { ok: true, data };
  }

  @Get('accounts')
  async accounts(
    @CurrentUser() user: AuthUser,
  ): Promise<ApiResponse<TemplateAccount[]>> {
    assertCanListTemplates(user);
    const data = await this.templatesService.listAccounts(user.area);
    return { ok: true, data };
  }

  @Get('summary')
  async summary(
    @CurrentUser() user: AuthUser,
  ): Promise<ApiResponse<TemplateSummary>> {
    assertPermission(user, PERMISSION.TEMPLATES_STATS);
    const data = await this.templatesService.getSummary(user.area);
    return { ok: true, data };
  }

  @Post('sync')
  async sync(
    @CurrentUser() user: AuthUser,
  ): Promise<ApiResponse<TemplateSyncResult>> {
    assertPermission(user, PERMISSION.TEMPLATES_SYNC);
    const data = await this.templatesService.sync(user);
    return { ok: true, data };
  }

  @Post('validate')
  async validate(
    @CurrentUser() user: AuthUser,
    @Body() body: ValidateTemplateDto,
  ): Promise<ApiResponse<TemplateValidateResult>> {
    assertCanCreateTemplates(user);
    const data = await this.templatesService.validateBuilder(user.area, body);
    return { ok: true, data };
  }

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body() body: CreateTemplateDto,
  ): Promise<ApiResponse<TemplateCreateResult>> {
    assertCanCreateTemplates(user);
    const data = await this.templatesService.create(user.area, user.id, body);
    return { ok: true, data };
  }

  @Get(':id/definition')
  async definition(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<TemplateDefinition>> {
    assertCanListTemplates(user);
    const data = await this.templatesService.getDefinition(user.area, id);
    return { ok: true, data };
  }

  @Get(':id')
  async detail(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<TemplateDetail>> {
    assertCanListTemplates(user);
    const data = await this.templatesService.getById(user.area, id);
    return { ok: true, data };
  }

  @Patch(':id/flags')
  async updateFlags(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateTemplateFlagsDto,
  ): Promise<ApiResponse<TemplateDetail>> {
    assertPermission(user, PERMISSION.TEMPLATES_TOGGLE);
    const data = await this.templatesService.updateFlags(
      user.area,
      id,
      body,
    );
    return { ok: true, data };
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateTemplateDto,
  ): Promise<ApiResponse<TemplateCreateResult>> {
    assertCanCreateTemplates(user);
    const data = await this.templatesService.update(
      user.area,
      user.id,
      id,
      body,
    );
    return { ok: true, data };
  }
}
