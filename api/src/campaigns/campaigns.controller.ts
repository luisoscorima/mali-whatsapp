import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ProvisionedGuard } from '../auth/guards/provisioned.guard';
import type { ApiResponse, AuthUser } from '../auth/auth.types';
import { assertCanCreateCampaigns, assertCanListCampaigns, assertCanViewCampaignStats } from '../auth/permission.util';
import { CampaignsService } from './campaigns.service';
import { RecipientsPreviewDto } from './dto/recipients-preview.dto';
import { parseCategorySlugs } from '../config/category-scope';
import type {
  CampaignDetail,
  CampaignHistoryPage,
  CampaignListItem,
  CampaignRetryActionResult,
  CampaignSummary,
  RecipientsPreviewResult,
  SendCampaignOutcome,
} from './campaigns.types';

@Controller('campaigns')
@UseGuards(JwtAuthGuard, ProvisionedGuard)
export class CampaignsController {
  constructor(private readonly campaignsService: CampaignsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query('month') month?: string,
    @Query('category') category?: string | string[],
  ): Promise<ApiResponse<CampaignListItem[]>> {
    assertCanListCampaigns(user);
    const data = await this.campaignsService.list(
      user.area,
      month,
      parseCategorySlugs(category),
    );
    return { ok: true, data };
  }

  @Get('history')
  async history(
    @CurrentUser() user: AuthUser,
    @Query('month') month?: string,
    @Query('category') category?: string | string[],
    @Query('segment') segment?: string | string[],
    @Query('mode') mode?: string,
    @Query('lineId') lineId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ): Promise<ApiResponse<CampaignHistoryPage>> {
    assertCanListCampaigns(user);
    const data = await this.campaignsService.listHistory(user.area, {
      month,
      categories: parseCategorySlugs(category),
      segments: Array.isArray(segment) ? segment : segment ? [segment] : [],
      mode,
      lineId: Number(lineId),
      page: Number(page),
      pageSize: Number(pageSize),
    });
    return { ok: true, data };
  }

  @Get('history/lines')
  async historyLines(
    @CurrentUser() user: AuthUser,
    @Query('category') category?: string | string[],
  ): Promise<ApiResponse<{ id: number; label: string }[]>> {
    assertCanListCampaigns(user);
    const data = await this.campaignsService.listHistoryLines(user.area, parseCategorySlugs(category));
    return { ok: true, data };
  }

  @Get('summary')
  async summary(
    @CurrentUser() user: AuthUser,
    @Query('month') month?: string,
    @Query('category') category?: string | string[],
  ): Promise<ApiResponse<CampaignSummary>> {
    assertCanViewCampaignStats(user);
    const data = await this.campaignsService.getSummary(
      user.area,
      month,
      parseCategorySlugs(category),
    );
    return { ok: true, data };
  }

  @Post('recipients-preview')
  async recipientsPreview(
    @CurrentUser() user: AuthUser,
    @Body() body: RecipientsPreviewDto,
    @Query('category') category?: string | string[],
  ): Promise<ApiResponse<RecipientsPreviewResult>> {
    assertCanCreateCampaigns(user);
    const data = await this.campaignsService.previewRecipients(
      user.area,
      body,
      parseCategorySlugs(category),
    );
    return { ok: true, data };
  }

  @Get('lines')
  async lines(
    @CurrentUser() user: AuthUser,
    @Query('category') category?: string | string[],
  ) {
    assertCanCreateCampaigns(user);
    return {
      ok: true,
      data: await this.campaignsService.listSendableLines(
        user.area,
        parseCategorySlugs(category),
      ),
    };
  }

  @Post('send')
  async send(
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, unknown>,
    @Query('category') category?: string | string[],
  ): Promise<ApiResponse<SendCampaignOutcome>> {
    assertCanCreateCampaigns(user);
    const data = await this.campaignsService.sendCampaign(
      user,
      body,
      parseCategorySlugs(category),
    );
    return { ok: true, data };
  }

  @Get(':id/failed-export')
  async exportFailed(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ): Promise<void> {
    assertCanViewCampaignStats(user);
    const { buffer, filename } = await this.campaignsService.exportFailedCsv(
      user.area,
      id,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Get(':id/logs-export')
  async exportLogs(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Query('filter') filter: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    assertCanViewCampaignStats(user);
    const { buffer, filename } = await this.campaignsService.exportLogsXlsx(
      user.area,
      id,
      String(filter || '').trim(),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Get(':id/incidents-export')
  async exportIncidents(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Query('filter') filter: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    assertCanViewCampaignStats(user);
    const { buffer, filename } = await this.campaignsService.exportIncidentsXlsx(
      user.area,
      id,
      String(filter || '').trim(),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Get(':id/responders-export')
  async exportResponders(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ): Promise<void> {
    assertCanViewCampaignStats(user);
    const { buffer, filename } = await this.campaignsService.exportRespondersXlsx(
      user.area,
      id,
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Post(':id/sync-cost')
  async syncCost(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<
    ApiResponse<{
      amount: number;
      currency: string;
      source: string;
      isEstimated: boolean;
      deliveredCount: number;
    }>
  > {
    assertCanViewCampaignStats(user);
    const data = await this.campaignsService.syncCost(user.area, id);
    return { ok: true, data };
  }

  @Post(':id/retry-failed')
  async retryFailed(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<CampaignRetryActionResult>> {
    assertCanCreateCampaigns(user);
    const data = await this.campaignsService.retryFailed(user, id);
    return { ok: true, data };
  }

  @Patch(':id/schedule')
  async reschedule(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { scheduledAt?: unknown },
  ): Promise<ApiResponse<{ scheduled_at: string }>> {
    assertCanCreateCampaigns(user);
    const data = await this.campaignsService.reschedule(user, id, body?.scheduledAt);
    return { ok: true, data };
  }

  @Get(':id')
  async detail(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<CampaignDetail>> {
    assertCanListCampaigns(user);
    const data = await this.campaignsService.getById(user.area, id);
    return { ok: true, data };
  }
}
