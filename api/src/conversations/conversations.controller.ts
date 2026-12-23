import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { parseCategorySlugs } from '../config/category-scope';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ProvisionedGuard } from '../auth/guards/provisioned.guard';
import type { ApiResponse, AuthUser } from '../auth/auth.types';
import {
  assertCanExportConversation,
  assertCanManageConversations,
  assertCanSendTemplatesFromChat,
  assertPermission,
  hasPermission,
} from '../auth/permission.util';
import { PERMISSION } from '../auth/roles';
import { MAX_CONVERSATION_ATTACHMENT_INPUT_BYTES } from './conversation-whatsapp.util';
import { ConversationsService } from './conversations.service';
import type {
  EnsureConversationResult,
  InboxDetail,
  InboxMessage,
  InboxListResult,
  InboxOlderMessagesResult,
  InboxUnreadCountResult,
  OpenChatLine,
  ReplyResult,
  UpdateConversationModeResult,
  InboxConversationUpdates,
  ConversationAssigneesResult,
  AssignConversationResult,
  MessageReactionResult,
} from './conversations.types';
import {
  ReplyConversationDto,
  ScheduleConversationDto,
  UpdateConversationModeDto,
  LeadScoreDto,
  AssignConversationDto,
  BulkAssignConversationsDto,
  ArchiveConversationDto,
  MessageReactionDto,
} from './dto/conversations.dto';

@Controller('conversations')
@UseGuards(JwtAuthGuard, ProvisionedGuard)
export class ConversationsController {
  constructor(private readonly conversationsService: ConversationsService) {}

  @Get('summary')
  async summary(
    @CurrentUser() user: AuthUser,
    @Query('days') days?: string,
    @Query('advisor_id') advisorId?: string,
    @Query('category') category?: string | string[],
  ) {
    if (
      !hasPermission(user, PERMISSION.CONVERSATIONS_STATS_GLOBAL) &&
      !hasPermission(user, PERMISSION.CONVERSATIONS_STATS_OWN) &&
      !hasPermission(user, PERMISSION.CONVERSATIONS_MANAGE)
    ) {
      assertPermission(user, PERMISSION.CONVERSATIONS_STATS_OWN);
    }
    const data = await this.conversationsService.getSummary(
      user,
      days,
      advisorId,
      parseCategorySlugs(category),
    );
    return { ok: true, data };
  }

  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, string | string[] | undefined>,
  ): Promise<ApiResponse<InboxListResult>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.list(user, query);
    return { ok: true, data };
  }

  /** Alias de GET /me/categories (sin exigir conversations.manage). */
  @Get('categories')
  async categories(
    @CurrentUser() user: AuthUser,
  ): Promise<ApiResponse<Array<{ slug: string; label: string }>>> {
    const data = await this.conversationsService.listEducationCategories(user);
    return { ok: true, data };
  }

  @Get('unread-count')
  async unreadCount(
    @CurrentUser() user: AuthUser,
  ): Promise<ApiResponse<InboxUnreadCountResult>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.getUnreadCount(user);
    return { ok: true, data };
  }

  @Get('assignees')
  async listAssignees(
    @CurrentUser() user: AuthUser,
  ): Promise<ApiResponse<ConversationAssigneesResult>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.listAssignees(user);
    return { ok: true, data };
  }

  @Post('bulk-assign')
  async bulkAssign(
    @CurrentUser() user: AuthUser,
    @Body() body: BulkAssignConversationsDto,
  ): Promise<ApiResponse<{ updated: number }>> {
    assertCanManageConversations(user);
    const raw = body.assigned_user_id;
    const assignedUserId =
      raw === null || raw === undefined ? null : Number(raw);
    const data = await this.conversationsService.bulkAssignConversations(
      user,
      body.contact_ids,
      assignedUserId,
    );
    return { ok: true, data };
  }

  @Get('service-replies')
  async serviceReplies(
    @CurrentUser() user: AuthUser,
    @Query('category') category?: string | string[],
  ) {
    assertCanManageConversations(user);
    const data = await this.conversationsService.getServiceReplyEstimate(user, category);
    return { ok: true, data };
  }

  @Get('open-lines')
  async openLines(
    @CurrentUser() user: AuthUser,
    @Query('category') category?: string | string[],
  ): Promise<ApiResponse<OpenChatLine[]>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.listOpenChatLines(
      user,
      parseCategorySlugs(category),
    );
    return { ok: true, data };
  }

  @Post('from-contact/:contactId')
  async ensureFromContact(
    @CurrentUser() user: AuthUser,
    @Param('contactId', ParseIntPipe) contactId: number,
    @Body() body?: { whatsappLineId?: number },
  ): Promise<ApiResponse<EnsureConversationResult>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.ensureFromContact(
      user,
      contactId,
      body?.whatsappLineId,
    );
    return { ok: true, data };
  }

  @Post(':id/send-template')
  async sendTemplate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
  ) {
    assertCanManageConversations(user);
    assertCanSendTemplatesFromChat(user);
    const data = await this.conversationsService.sendDirectTemplate(
      user,
      id,
      body,
    );
    return { ok: true, data };
  }

  @Post(':id/start-flow')
  async startFlow(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { flow_id?: number },
  ) {
    assertCanManageConversations(user);
    const flowId = Number(body?.flow_id);
    const data = await this.conversationsService.startFlow(user, id, flowId);
    return { ok: true, data };
  }

  @Post(':id/reply')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_CONVERSATION_ATTACHMENT_INPUT_BYTES + 1, files: 1 },
    }),
  )
  async reply(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ReplyConversationDto,
    @UploadedFile()
    file?: { buffer: Buffer; mimetype: string; originalname: string },
  ): Promise<ApiResponse<ReplyResult>> {
    assertCanManageConversations(user);
    const replyToId =
      body.reply_to_message_id != null && body.reply_to_message_id !== ''
        ? Number(body.reply_to_message_id)
        : undefined;
    const data = await this.conversationsService.reply(
      user,
      id,
      body.message ?? '',
      file,
      Number.isInteger(replyToId) && replyToId! > 0 ? replyToId : undefined,
      body.voice_note === 'true',
    );
    return { ok: true, data };
  }

  @Post(':id/schedule')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_CONVERSATION_ATTACHMENT_INPUT_BYTES + 1, files: 1 },
    }),
  )
  async schedule(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ScheduleConversationDto,
    @UploadedFile()
    file?: { buffer: Buffer; mimetype: string; originalname: string },
  ): Promise<ApiResponse<ReplyResult>> {
    assertCanManageConversations(user);
    if (body.voice_note === 'true') {
      throw new BadRequestException(
        'No se pueden programar notas de voz. Envía la nota ahora o programa un audio como adjunto.',
      );
    }
    const replyToId =
      body.reply_to_message_id != null && body.reply_to_message_id !== ''
        ? Number(body.reply_to_message_id)
        : undefined;
    const data = await this.conversationsService.scheduleReply(
      user,
      id,
      body.message ?? '',
      body.scheduled_at,
      file,
      Number.isInteger(replyToId) && replyToId! > 0 ? replyToId : undefined,
    );
    return { ok: true, data };
  }

  @Get(':id/scheduled-messages')
  async listScheduled(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<InboxMessage[]>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.listScheduledMessages(user, id);
    return { ok: true, data };
  }

  @Delete(':id/scheduled-messages/:messageId')
  async cancelScheduled(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('messageId', ParseIntPipe) messageId: number,
  ): Promise<ApiResponse<{ deleted: true }>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.cancelScheduledMessage(
      user,
      id,
      messageId,
    );
    return { ok: true, data };
  }

  @Patch(':id/assign')
  async assign(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: AssignConversationDto,
  ): Promise<ApiResponse<AssignConversationResult>> {
    assertCanManageConversations(user);
    const raw = body.assigned_user_id;
    const assignedUserId =
      raw === null || raw === undefined ? null : Number(raw);
    const data = await this.conversationsService.assignConversation(
      user,
      id,
      assignedUserId,
      { confirmContacted: body.confirm_contacted, reason: body.reason },
    );
    return { ok: true, data };
  }

  @Patch(':id/mode')
  async updateMode(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateConversationModeDto,
  ): Promise<ApiResponse<UpdateConversationModeResult>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.updateMode(
      user,
      id,
      body.status,
    );
    return { ok: true, data };
  }

  @Post(':id/mark-unread')
  async markUnread(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<{ ok: true }>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.markUnread(user, id);
    return { ok: true, data };
  }

  @Patch(':id/archive')
  async setArchived(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ArchiveConversationDto,
  ): Promise<ApiResponse<{ archived: boolean }>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.setArchived(
      user,
      id,
      body.archived,
    );
    return { ok: true, data };
  }

  @Post(':id/lead-score')
  async leadScore(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: LeadScoreDto,
  ): Promise<ApiResponse<{ lead_score: number | null }>> {
    assertCanManageConversations(user);
    const clear = String(body.lead_score_clear ?? '').trim() === '1';
    const data = await this.conversationsService.setLeadScore(
      user,
      id,
      clear,
      body.lead_score,
    );
    return { ok: true, data };
  }

  @Get(':id/export')
  async exportConversation(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ): Promise<void> {
    assertCanExportConversation(user);
    const { buffer, filename } =
      await this.conversationsService.exportConversation(user, id);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Post(':id/messages/:messageId/retry')
  async retryMessage(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('messageId', ParseIntPipe) messageId: number,
  ): Promise<ApiResponse<InboxMessage>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.retryOutboundMessage(
      user,
      id,
      messageId,
    );
    return { ok: true, data };
  }

  @Post(':id/messages/:messageId/react')
  async reactToMessage(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('messageId', ParseIntPipe) messageId: number,
    @Body() body: MessageReactionDto,
  ): Promise<ApiResponse<MessageReactionResult>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.reactToMessage(
      user,
      id,
      messageId,
      body.emoji,
    );
    return { ok: true, data };
  }

  @Get(':id/messages/:messageId/download')
  async downloadMessageMedia(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('messageId', ParseIntPipe) messageId: number,
    @Res() res: Response,
  ): Promise<void> {
    assertCanManageConversations(user);
    await this.conversationsService.downloadMessageMedia(
      user,
      id,
      messageId,
      res,
    );
  }

  @Get(':id/updates')
  async updates(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Query('after_message_id') afterMessageId?: string,
    @Query('after_audit_id') afterAuditId?: string,
    @Query('visible_from_id') visibleFromId?: string,
  ): Promise<ApiResponse<InboxConversationUpdates>> {
    assertCanManageConversations(user);
    const afterId = Number(afterMessageId ?? 0) || 0;
    const auditAfter = BigInt(afterAuditId ?? 0) || BigInt(0);
    const data = await this.conversationsService.getUpdates(
      user,
      id,
      afterId,
      auditAfter,
      Number(visibleFromId) || 0,
    );
    return { ok: true, data };
  }

  @Get(':id/messages')
  async olderMessages(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Query('before_id') beforeId?: string,
    @Query('limit') limit?: string,
    @Query('after_id') afterId?: string,
  ): Promise<ApiResponse<InboxOlderMessagesResult>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.getOlderMessages(
      user,
      id,
      beforeId,
      limit,
      afterId,
    );
    return { ok: true, data };
  }

  @Get(':id')
  async detail(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Query('message_id') messageId?: string,
  ): Promise<ApiResponse<InboxDetail>> {
    assertCanManageConversations(user);
    const data = await this.conversationsService.getDetail(user, id, messageId);
    return { ok: true, data };
  }
}
