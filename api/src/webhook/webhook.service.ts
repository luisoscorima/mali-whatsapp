import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import type { BusinessArea } from '../config/areas';
import { educationWriteArea, isEducationAreaSlug } from '../config/education-scope';
import { sanitizeApiResponse } from '../conversations/api-sanitize.util';
import { setMessageSender } from '../conversations/chat-sender.util';
import {
  downloadWhatsAppMediaBuffer,
  sendSessionTextMessage,
} from '../conversations/conversation-whatsapp.util';
import {
  saveInboundChatMediaFromBuffer,
  withRoutingPhoneNumberId,
} from '../conversations/chat-media.util';
import { FlowsService } from '../flows/flows.service';
import { MetaLeadgenService } from '../leads/meta-leadgen.service';
import { LeadsService } from '../leads/leads.service';
import { MaliOneLinksCatalogService } from '../leads/mali-one-links-catalog.service';
import { MaliOneChannelEventService } from '../leads/mali-one-channel-event.service';
import { EducationLeadWorkflowService } from '../leads/education-lead-workflow.service';
import { matchMaliOneWhatsappLink } from '../leads/mali-one-link-match.util';
import { matchWebButtonWhatsapp } from '../leads/web-button-match.util';
import { isEducationAttentionArea } from '../leads/education-lead-context.util';
import {
  extractInboundReplyToWaMessageId,
  resolveEducationInboundAttribution,
} from '../leads/education-inbound-attribution.util';
import { PrismaService } from '../prisma/prisma.service';
import { PersonResolverService } from '../people/person-resolver.service';
import { isWhatsAppBsuid } from '../conversations/whatsapp-recipient.util';
import { chooseWhatsAppIdentityMatch } from '../conversations/whatsapp-identity.util';
import {
  mergeComplementaryContacts,
  mergeComplementaryConversations,
} from '../contacts/merge-complementary-contacts.util';
import {
  isBusinessHoursConfigOperational,
  isWithinBusinessHours,
  parseBusinessHoursConfig,
} from '../settings/business-hours.util';
import { parseAiConfigValue } from '../settings/ai-config.util';
import {
  getWhatsAppCredentialsForArea,
} from '../templates/whatsapp-meta.util';
import { processInboundReferral } from './meta-ctwa-referral.util';
import { rebindPamCutoverIdentity } from './pam-cutover-identity.util';
import { getInboundLineByPhoneNumberId } from '../meta-settings/meta-settings.store';
import { resolveInboundArea } from './webhook-area.util';
import {
  extractInboundButtonPayload,
  extractInboundMessagePreview,
  extractInboundMediaRef,
  extractInboundProfileName,
  extractInboundSenderIdentity,
  extractInboundUsername,
  parseWhatsAppInboundTimestamp,
  resolveInboundLinePhoneNumberId,
} from './webhook-inbound.util';
import {
  extractInboundReaction,
  setMessageReaction,
} from '../conversations/chat-reaction.util';
import {
  getAiResponse,
  TRANSFER_TO_HUMAN_NOTICE,
  UNAVAILABLE_REPLY_MESSAGE,
} from './ai-response.util';
import type { MetaWebhookBody, MetaWebhookChangeValue } from './webhook.types';
import { readVerifyToken, verifyWebhookSignature } from './webhook-verify.util';
import { applyCampaignDeliveryWebhook } from '../campaigns/campaign-delivery-status.util';

@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly flowsService: FlowsService,
    private readonly metaLeadgen: MetaLeadgenService,
    private readonly leadsService: LeadsService,
    private readonly maliOneLinksCatalog: MaliOneLinksCatalogService,
    private readonly people: PersonResolverService,
    private readonly oneChannelEvents: MaliOneChannelEventService,
    private readonly educationLeads: EducationLeadWorkflowService,
  ) {}

  handleVerification(
    mode: string | undefined,
    token: string | undefined,
    challenge: string | undefined,
    res: Response,
  ): void {
    const expected = readVerifyToken();
    this.logger.log(
      `Webhook GET verificacion (mode=${mode || 'n/a'}, hasExpected=${Boolean(expected)})`,
    );
    if (mode === 'subscribe' && expected && token === expected && challenge) {
      res.status(200).send(challenge);
      return;
    }
    res.sendStatus(403);
  }

  async handlePost(req: Request, body: MetaWebhookBody): Promise<void> {
    this.logger.log(
      `Webhook POST (object=${body?.object || 'n/a'}, entries=${body?.entry?.length ?? 0})`,
    );

    if (!verifyWebhookSignature(req)) {
      this.logger.warn('Webhook POST: firma invalida o APP_SECRET ausente');
      throw new UnauthorizedException('Invalid webhook signature');
    }

    if (body?.object === 'page') {
      const n = await this.metaLeadgen.processPageLeadgenWebhook(
        body as unknown as Record<string, unknown>,
      );
      this.logger.log(`Webhook Page leadgen procesados=${n}`);
      return;
    }

    const webhookDebug =
      String(process.env.WEBHOOK_DEBUG || '')
        .trim()
        .toLowerCase() === 'true';
    const entries = body.entry ?? [];

    for (const entry of entries) {
      for (const change of entry.changes ?? []) {
        if (change.field === 'message_template_status_update') {
          await this.handleTemplateStatusUpdate(change.value, entry.id);
          continue;
        }

        const value = change.value ?? {};
        if (webhookDebug) {
          this.logger.log(
            `Webhook DEBUG field=${change.field || 'n/a'} messages=${value.messages?.length ?? 0} statuses=${value.statuses?.length ?? 0}`,
          );
        }

        const inboundCount = Array.isArray(value.messages)
          ? value.messages.length
          : 0;
        if (inboundCount > 0) {
          this.logger.log(
            `Webhook inbound: ${inboundCount} mensaje(s), phone_number_id=${value.metadata?.phone_number_id ?? 'n/a'}`,
          );
        }

        await this.persistInboundMessages(value, {
          wabaEntryId: entry.id,
          field: change.field,
        });

        for (const status of value.statuses ?? []) {
          await this.applyDeliveryStatus(status);
        }
      }
    }

    this.logger.log(`Webhook POST procesado (${entries.length} entries)`);
  }

  private async handleTemplateStatusUpdate(
    value: MetaWebhookChangeValue | undefined,
    wabaEntryId: string | undefined,
  ): Promise<void> {
    const templateName = String(
      value?.message_template_name || value?.name || '',
    ).trim();
    const templateLanguage = String(
      value?.message_template_language || value?.language || '',
    ).trim();
    const event = String(value?.event || value?.message_template_status || '')
      .trim()
      .toUpperCase();
    const reason = value?.reason || value?.rejection_reason || null;
    if (!templateName || !event) return;

    const { area } = resolveInboundArea(value, wabaEntryId);
    if (!area) {
      const wabaId = String(wabaEntryId || '').trim();
      const waba = wabaId
        ? await this.prisma.whatsapp_wabas.findUnique({
            where: { meta_waba_id: wabaId },
            select: { id: true },
          })
        : null;
      if (waba) {
        await this.prisma.whatsapp_templates.updateMany({
          where: {
            whatsapp_waba_id: waba.id,
            name: templateName,
            ...(templateLanguage ? { language: templateLanguage } : {}),
          },
          data: {
            status: event,
            rejection_reason: reason ? String(reason) : null,
            synced_at: new Date(),
          },
        });
        return;
      }
      this.logger.warn(
        `Webhook plantilla: no se pudo resolver area (${templateName})`,
      );
      return;
    }

    const wabaId = String(wabaEntryId || '').trim();
    const waba = wabaId
      ? await this.prisma.whatsapp_wabas.findUnique({
          where: { meta_waba_id: wabaId },
          select: { id: true },
        })
      : null;
    await this.prisma.whatsapp_templates.updateMany({
      where: {
        area,
        name: templateName,
        ...(templateLanguage ? { language: templateLanguage } : {}),
        ...(waba ? { whatsapp_waba_id: waba.id } : {}),
      },
      data: {
        status: event,
        rejection_reason: reason ? String(reason) : null,
        synced_at: new Date(),
      },
    });
  }

  private async applyDeliveryStatus(
    status: Record<string, unknown>,
  ): Promise<void> {
    const messageId = String(status.id || '').trim();
    const mappedStatus = String(status.status || '')
      .trim()
      .toLowerCase();
    if (!messageId || !mappedStatus) return;

    if (mappedStatus === 'failed') {
      const errors = Array.isArray(status.errors) ? status.errors : [];
      const first =
        errors[0] && typeof errors[0] === 'object'
          ? (errors[0] as Record<string, unknown>)
          : null;
      const data =
        first?.error_data && typeof first.error_data === 'object'
          ? (first.error_data as Record<string, unknown>)
          : null;
      const detail = String(data?.details || first?.title || first?.message || '').trim();
      this.logger.warn(
        `Webhook entrega fallida id=${messageId} code=${String(first?.code ?? 'n/a')} ${detail}`.trim(),
      );
    }

    await applyCampaignDeliveryWebhook(
      this.prisma,
      messageId,
      mappedStatus,
      status,
    );
  }

  private async resolveAreaFromSenderPhones(
    senderPhones: string[],
  ): Promise<BusinessArea | null> {
    const phones = Array.from(
      new Set(senderPhones.map((p) => String(p || '').trim()).filter(Boolean)),
    );
    if (phones.length === 0) return null;

    const [contacts, conversations, campaigns] = await Promise.all([
      this.prisma.contacts.findMany({
        where: { phone: { in: phones } },
        select: { area: true },
        distinct: ['area'],
      }),
      this.prisma.conversations.findMany({
        where: { phone: { in: phones } },
        select: { area: true },
        distinct: ['area'],
      }),
      this.prisma.campaign_logs.findMany({
        where: { phone: { in: phones } },
        select: { campaigns: { select: { area: true } } },
      }),
    ]);

    const areas = new Set<string>();
    for (const row of contacts) areas.add(row.area);
    for (const row of conversations) areas.add(row.area);
    for (const row of campaigns) {
      if (row.campaigns?.area) areas.add(row.campaigns.area);
    }
    areas.delete('');
    if (areas.size === 1) return Array.from(areas)[0] as BusinessArea;
    return null;
  }

  private async persistAndSendOutbound(input: {
    area: BusinessArea;
    conversationId: number;
    phone: string;
    text: string;
    isAi: boolean;
    phoneNumberId?: string | null;
    outboundSource?: string;
  }): Promise<boolean> {
    const toSend = String(input.text || '').slice(0, 4096);
    if (!toSend) return false;
    try {
      let lineId = String(input.phoneNumberId || '').trim() || null;
      if (!lineId) {
        const conv = await this.prisma.conversations.findUnique({
          where: { id: input.conversationId },
          select: { whatsapp_phone_number_id: true },
        });
        lineId = String(conv?.whatsapp_phone_number_id || '').trim() || null;
      }
      const apiResponse = await sendSessionTextMessage({
        to: input.phone,
        text: toSend,
        area: input.area,
        phoneNumberId: lineId,
      });
      const msgId = apiResponse.messages?.[0]?.id || null;
      let payload = sanitizeApiResponse(apiResponse) as Record<string, unknown>;
      if (input.outboundSource) {
        payload.source = input.outboundSource;
      }
      payload = withRoutingPhoneNumberId(
        setMessageSender(payload, input.isAi ? 'IA' : 'Automático'),
        lineId,
      );
      await this.prisma.chat_messages.create({
        data: {
          conversation_id: input.conversationId,
          direction: 'outbound',
          wa_message_id: msgId,
          body_text: toSend,
          message_type: 'text',
          raw_payload: payload as Prisma.InputJsonValue,
          is_ai: input.isAi,
        },
      });
      await this.prisma.conversations.update({
        where: { id: input.conversationId },
        data: { last_message_at: new Date(), updated_at: new Date() },
      });
      return true;
    } catch (error) {
      this.logger.warn(
        `persistAndSendOutbound fallo: ${error instanceof Error ? error.message : error}`,
      );
      return false;
    }
  }

  private async maybeOutsideHoursReply(input: {
    area: BusinessArea;
    conversationId: number;
    phone: string;
    phoneNumberId: string | null;
  }): Promise<boolean> {
    const settingsArea = await this.settingsAreaForConversation(input.conversationId, input.area);
    const settingsRow = await this.prisma.app_settings.findFirst({
      where: { area: settingsArea, key: 'business_hours' },
      select: { value: true },
    });
    const bhCfg = parseBusinessHoursConfig(settingsRow?.value);
    if (!isBusinessHoursConfigOperational(bhCfg)) return false;
    if (isWithinBusinessHours(bhCfg, new Date())) return false;

    const conv = await this.prisma.conversations.findUnique({
      where: { id: input.conversationId },
      select: { outside_hours_notice_sent_at: true },
    });
    if (!conv || conv.outside_hours_notice_sent_at != null) return true;

    const sent = await this.persistAndSendOutbound({
      area: input.area,
      conversationId: input.conversationId,
      phone: input.phone,
      text: bhCfg!.outside_hours_message,
      isAi: false,
      phoneNumberId: input.phoneNumberId,
      outboundSource: 'outside_hours',
    });
    if (sent) {
      await this.prisma.conversations.update({
        where: { id: input.conversationId },
        data: {
          outside_hours_notice_sent_at: new Date(),
          updated_at: new Date(),
        },
      });
    }
    return true;
  }

  private async tryStoreInboundMedia(input: {
    chatMessageId: number;
    msg: Record<string, unknown>;
    area: BusinessArea;
    conversationId: number;
    phoneNumberId?: string | null;
  }): Promise<void> {
    const ref = extractInboundMediaRef(input.msg);
    if (!ref) return;

    try {
      const { buffer, mimeType } = await downloadWhatsAppMediaBuffer({
        mediaId: ref.mediaId,
        area: input.area,
        phoneNumberId: input.phoneNumberId,
      });
      const localPreview = await saveInboundChatMediaFromBuffer({
        buffer,
        conversationId: input.conversationId,
        mimeType,
      });
      await this.prisma.$executeRaw`
        UPDATE chat_messages
        SET raw_payload = COALESCE(raw_payload, '{}'::jsonb) || ${JSON.stringify({ local_preview: localPreview })}::jsonb
        WHERE id = ${input.chatMessageId}
      `;
    } catch (error) {
      this.logger.warn(
        `Webhook inbound: no se pudo guardar media (${error instanceof Error ? error.message : error})`,
      );
    }
  }

  private async settingsAreaForConversation(conversationId: number, fallback: string): Promise<string> {
    const row = await this.prisma.conversations.findUnique({
      where: { id: conversationId },
      select: {
        area: true,
        whatsapp_line: {
          select: { program_key: true, business_area: { select: { slug: true } } },
        },
      },
    });
    const program = String(row?.whatsapp_line?.program_key || '').trim().toLowerCase();
    if (
      row?.whatsapp_line?.business_area?.slug === 'educacion' &&
      /^[a-z][a-z0-9_]{0,9}$/.test(program)
    ) {
      return `educacion_${program}`;
    }
    return row?.area || fallback;
  }

  private async maybeAutoReplyWithAi(input: {
    area: BusinessArea;
    conversationId: number;
    messageType: string;
    phone: string;
    chatMessageId: number;
    userText: string;
    phoneNumberId: string | null;
  }): Promise<void> {
    if (String(input.messageType || '').trim() !== 'text') return;
    if (!String(process.env.GROQ_API_KEY || '').trim()) return;

    const conv = await this.prisma.conversations.findUnique({
      where: { id: input.conversationId },
      select: { status: true },
    });
    if (!conv || String(conv.status || '').trim() !== 'bot') return;

    const settingsArea = await this.settingsAreaForConversation(input.conversationId, input.area);
    const settingsRow = await this.prisma.app_settings.findFirst({
      where: { area: settingsArea, key: 'ai_config' },
      select: { value: true },
    });
    const aiCfg = parseAiConfigValue(settingsRow?.value);
    if (!aiCfg?.enabled) return;

    const userText = String(input.userText ?? '').trim();
    if (!userText || userText === '(vacío)') return;

    const histRows = await this.prisma.chat_messages.findMany({
      where: {
        conversation_id: input.conversationId,
        id: { not: input.chatMessageId },
      },
      orderBy: { created_at: 'desc' },
      take: 4,
      select: { direction: true, body_text: true },
    });

    const history = histRows.reverse().map((row) => ({
      role: (String(row.direction) === 'inbound' ? 'user' : 'model') as
        'user' | 'model',
      text: String(row.body_text || '').slice(0, 8000),
    }));

    const replyText = await getAiResponse(userText, history, aiCfg, input.area);

    const iaFallo =
      replyText == null || replyText === UNAVAILABLE_REPLY_MESSAGE;
    if (iaFallo) {
      await this.prisma.conversations.update({
        where: { id: input.conversationId },
        data: {
          status: 'human',
          automation_touched_at: new Date(),
          updated_at: new Date(),
        },
      });
      await this.persistAndSendOutbound({
        area: input.area,
        conversationId: input.conversationId,
        phone: input.phone,
        text: UNAVAILABLE_REPLY_MESSAGE,
        isAi: false,
        phoneNumberId: input.phoneNumberId,
      });
      return;
    }

    const transferKw = String(aiCfg.transfer_keyword || '[TRANSFERIR]').trim();
    if (transferKw && replyText.includes(transferKw)) {
      await this.persistAndSendOutbound({
        area: input.area,
        conversationId: input.conversationId,
        phone: input.phone,
        text: TRANSFER_TO_HUMAN_NOTICE,
        isAi: true,
        phoneNumberId: input.phoneNumberId,
      });
      await this.prisma.conversations.update({
        where: { id: input.conversationId },
        data: {
          status: 'human',
          automation_touched_at: new Date(),
          updated_at: new Date(),
        },
      });
      return;
    }

    await this.persistAndSendOutbound({
      area: input.area,
      conversationId: input.conversationId,
      phone: input.phone,
      text: replyText,
      isAi: true,
      phoneNumberId: input.phoneNumberId,
    });
    await this.prisma.conversations.update({
      where: { id: input.conversationId },
      data: { automation_touched_at: new Date(), updated_at: new Date() },
    });
  }

  private async persistInboundMessages(
    value: MetaWebhookChangeValue,
    context: { wabaEntryId?: string; field?: string },
  ): Promise<void> {
    const messages = Array.isArray(value.messages) ? value.messages : [];
    if (messages.length === 0) return;

    let { area, source } = resolveInboundArea(value, context.wabaEntryId);
    // Línea inactiva o sin token: el área sigue siendo la suya, no la del remitente.
    const inboundLine = getInboundLineByPhoneNumberId(value.metadata?.phone_number_id);
    if (!area && inboundLine) {
      area = inboundLine.area;
      source = 'phone_number_id';
    }
    const senderPhones = messages
      .map((m) => extractInboundSenderIdentity(m, value.contacts)?.phone)
      .filter((phone): phone is string => Boolean(phone));
    const areaByPhone = await this.resolveAreaFromSenderPhones(senderPhones);

    if (!area && areaByPhone) {
      area = areaByPhone;
      source = 'sender_phone_db';
    } else if (area && areaByPhone && area !== areaByPhone) {
      this.logger.warn(
        `Webhook inbound: telefono en otra area BD (${areaByPhone}); se usa phone_number_id (${area})`,
      );
    }

    if (!area) {
      this.logger.warn(
        'Webhook: no se pudo resolver area para mensajes entrantes',
      );
      return;
    }

    // Identidad/captación: solo área canónica. CA/EP/General = categoría de la línea.
    const routedArea = area;
    area = educationWriteArea(area) as BusinessArea;
    if (area !== routedArea) {
      this.logger.log(
        `Webhook inbound: area canónica=${area} (ruta=${routedArea}) via ${source}`,
      );
    } else if (source !== 'phone_number_id') {
      this.logger.log(`Webhook inbound: area=${area} via ${source}`);
    }

    let saved = 0;
    for (const msg of messages) {
      const record = msg as Record<string, unknown>;
      const waId = String(record.id || '').trim();
      const system =
        record.system && typeof record.system === 'object'
          ? (record.system as Record<string, unknown>)
          : null;
      const identityChangeType = String(system?.type ?? '').trim();
      if (
        record.type === 'system' &&
        [
          'user_changed_number',
          'user_changed_user_id',
          'user_identity_changed',
        ].includes(identityChangeType)
      ) {
        const previousUserId = String(system?.previous_user_id ?? '').trim();
        const newUserId = String(
          system?.user_id ?? record.from_user_id ?? '',
        ).trim();
        const eventData = {
          area,
          wa_message_id: waId || null,
          event_type: identityChangeType,
          previous_user_id: isWhatsAppBsuid(previousUserId)
            ? previousUserId
            : null,
          new_user_id: isWhatsAppBsuid(newUserId) ? newUserId : null,
          raw_payload: record as Prisma.InputJsonValue,
        };
        if (waId) {
          await this.prisma.whatsapp_identity_events.upsert({
            where: { area_wa_message_id: { area, wa_message_id: waId } },
            create: eventData,
            update: {},
          });
        } else {
          await this.prisma.whatsapp_identity_events.create({
            data: eventData,
          });
        }
        continue;
      }
      const sender = extractInboundSenderIdentity(record, value.contacts);
      if (!sender) {
        this.logger.warn(
          'Webhook inbound: mensaje sin teléfono ni BSUID válido',
        );
        continue;
      }
      const { userId } = sender;
      let { phone, recipient: from } = sender;
      const linePhoneNumberId = resolveInboundLinePhoneNumberId(
        value,
        area,
        (slug) => getWhatsAppCredentialsForArea(slug).phoneNumberId,
      );
      const catalogLine = getInboundLineByPhoneNumberId(linePhoneNumberId);

      const pamCutover = await rebindPamCutoverIdentity(this.prisma, {
        area,
        metadataPhoneId: value.metadata?.phone_number_id,
        line: catalogLine,
        record,
        contacts: value.contacts,
        phone,
        userId,
      });
      if (pamCutover?.reboundChatId) {
        this.logger.log(
          `Webhook PAM: identidad actualizada en conversación ${pamCutover.reboundChatId}`,
        );
      }

      const contactByUserId = userId && !pamCutover
        ? await this.prisma.contacts.findFirst({
            where: { area, whatsapp_user_id: userId },
            select: {
              id: true,
              phone: true,
              whatsapp_user_id: true,
              email: true,
              dni: true,
              last_name: true,
              lead_status_id: true,
              lead_score: true,
            },
          })
        : null;
      const contactByPhone = phone && !pamCutover
        ? await this.prisma.contacts.findFirst({
            where: { area, phone },
            select: {
              id: true,
              phone: true,
              whatsapp_user_id: true,
              email: true,
              dni: true,
              last_name: true,
              lead_status_id: true,
              lead_score: true,
            },
          })
        : null;
      let contactMatch = chooseWhatsAppIdentityMatch(
        contactByUserId,
        contactByPhone,
        userId,
      );
      if (
        contactMatch.conflict === 'complementary' &&
        contactByUserId &&
        contactByPhone
      ) {
        const merged = await this.prisma.$transaction((tx) =>
          mergeComplementaryContacts(
            tx,
            area,
            contactByUserId,
            contactByPhone,
            catalogLine?.id,
          ),
        );
        this.logger.log(
          `Webhook inbound: merge complementario contactos keep=${merged.keepId} drop=${merged.dropId} area=${area}`,
        );
        contactMatch = {
          match: {
            ...(contactByUserId.id === merged.keepId
              ? contactByUserId
              : contactByPhone),
            id: merged.keepId,
            phone: merged.phone,
            whatsapp_user_id: merged.whatsappUserId,
          },
          conflict: 'none',
        };
      } else if (contactMatch.conflict === 'hard') {
        phone = null;
        from = userId!;
        this.logger.warn(
          `Webhook inbound: identidades de contacto en conflicto duro para area=${area}; se conserva BSUID`,
        );
      }
      let contactInArea = contactMatch.match;
      let contactId = pamCutover?.contactId ?? contactInArea?.id ?? null;
      if (!contactId && (phone || userId)) {
        try {
          const profileName = extractInboundProfileName(
            value.contacts,
            userId ?? from,
          );
          const resolved = await this.people.resolve(this.prisma, {
            area,
            phone,
            whatsapp_user_id: userId,
            name: profileName || undefined,
          });
          contactId = resolved.contact_id;
          contactInArea = {
            id: resolved.contact_id,
            phone,
            whatsapp_user_id: userId,
            email: null,
            dni: null,
            last_name: '',
            lead_status_id: null,
            lead_score: null,
          };
        } catch (error) {
          this.logger.warn(
            `Webhook inbound: no se pudo asegurar ficha ${area}: ${
              error instanceof Error ? error.message : error
            }`,
          );
        }
      }
      if (contactInArea && userId && !contactInArea.whatsapp_user_id) {
        await this.prisma.contacts.update({
          where: { id: contactInArea.id },
          data: { whatsapp_user_id: userId },
        });
      }
      if (contactId && catalogLine?.programId) {
        await this.prisma.contact_programs.upsert({
          where: {
            contact_id_program_id: {
              contact_id: contactId,
              program_id: catalogLine.programId,
            },
          },
          create: {
            contact_id: contactId,
            program_id: catalogLine.programId,
            source: 'whatsapp_line',
          },
          update: { last_seen_at: new Date() },
        });
      }

      const waProfileName = extractInboundProfileName(
        value.contacts,
        userId ?? from,
      );
      const waUsername = extractInboundUsername(value.contacts, userId ?? from);
      const { messageType, bodyText } = extractInboundMessagePreview(record);

      let existingByUserId = userId
        ? catalogLine
          ? await this.prisma.conversations.findUnique({
              where: {
                  whatsapp_line_id_whatsapp_user_id: {
                    whatsapp_line_id: catalogLine.id,
                    whatsapp_user_id: userId,
                  },
                },
              select: {
                id: true,
                phone: true,
                whatsapp_user_id: true,
                contact_id: true,
              },
            })
          : await this.prisma.conversations.findFirst({
              where: { area, whatsapp_user_id: userId },
              orderBy: { id: 'desc' },
              select: {
                id: true,
                phone: true,
                whatsapp_user_id: true,
                contact_id: true,
              },
            })
        : null;
      let existingByPhone = phone
        ? catalogLine
          ? await this.prisma.conversations.findUnique({
              where: {
                  whatsapp_line_id_phone: {
                    whatsapp_line_id: catalogLine.id,
                    phone,
                  },
                },
              select: {
                id: true,
                phone: true,
                whatsapp_user_id: true,
                contact_id: true,
              },
            })
          : await this.prisma.conversations.findFirst({
              where: { area, phone },
              orderBy: { id: 'desc' },
              select: {
                id: true,
                phone: true,
                whatsapp_user_id: true,
                contact_id: true,
              },
            })
        : null;
      let conversationMatch = chooseWhatsAppIdentityMatch(
        existingByUserId,
        existingByPhone,
        userId,
      );
      if (
        conversationMatch.conflict === 'complementary' &&
        phone &&
        userId &&
        contactId
      ) {
        const mergePhone = phone;
        const mergeUserId = userId;
        const dropContactId =
          existingByPhone?.contact_id &&
          existingByPhone.contact_id !== contactId
            ? existingByPhone.contact_id
            : null;
        await this.prisma.$transaction((tx) =>
          mergeComplementaryConversations(
            tx,
            area,
            contactId,
            dropContactId,
            mergePhone,
            mergeUserId,
            catalogLine?.id,
          ),
        );
        existingByUserId = catalogLine
          ? await this.prisma.conversations.findUnique({
              where: {
                whatsapp_line_id_whatsapp_user_id: {
                  whatsapp_line_id: catalogLine.id,
                  whatsapp_user_id: mergeUserId,
                },
              },
              select: {
                id: true,
                phone: true,
                whatsapp_user_id: true,
                contact_id: true,
              },
            })
          : await this.prisma.conversations.findFirst({
              where: { area, whatsapp_user_id: mergeUserId },
              orderBy: { id: 'desc' },
              select: {
                id: true,
                phone: true,
                whatsapp_user_id: true,
                contact_id: true,
              },
            });
        existingByPhone = catalogLine
          ? await this.prisma.conversations.findUnique({
              where: {
                whatsapp_line_id_phone: {
                  whatsapp_line_id: catalogLine.id,
                  phone: mergePhone,
                },
              },
              select: {
                id: true,
                phone: true,
                whatsapp_user_id: true,
                contact_id: true,
              },
            })
          : await this.prisma.conversations.findFirst({
              where: { area, phone: mergePhone },
              orderBy: { id: 'desc' },
              select: {
                id: true,
                phone: true,
                whatsapp_user_id: true,
                contact_id: true,
              },
            });
        conversationMatch = chooseWhatsAppIdentityMatch(
          existingByUserId,
          existingByPhone,
          mergeUserId,
        );
      }
      if (conversationMatch.conflict === 'hard') {
        phone = null;
        from = userId!;
        this.logger.warn(
          `Webhook inbound: identidades de conversación en conflicto duro para area=${area}; se conserva BSUID`,
        );
        conversationMatch = chooseWhatsAppIdentityMatch(
          existingByUserId,
          null,
          userId,
        );
      }
      const existing = conversationMatch.match;
      // Reacciones: no abren “cliente esperando”, no marcan unread ni mueven
      // last_user_message_at / last_message_at (Meta tampoco abre ventana 24h con ellas).
      if (messageType === 'reaction') {
        if (existing?.id) {
          await this.applyInboundReaction(area, existing.id, record);
        }
        continue;
      }
      const canAttachPhone =
        phone &&
        (!existing?.phone || existing.phone === phone) &&
        (!existingByPhone || existingByPhone.id === existing?.id);
      const canAttachUserId =
        userId &&
        (!existing?.whatsapp_user_id || existing.whatsapp_user_id === userId);
      const now = new Date();
      // Ventana 24 h de Meta = timestamp del mensaje, no la hora de llegada del webhook.
      const messageAt = parseWhatsAppInboundTimestamp(record, now.getTime()) ?? now;
      const webhookLagMs = now.getTime() - messageAt.getTime();
      if (webhookLagMs > 2 * 60 * 1000) {
        this.logger.warn(
          `Webhook inbound atrasado ${Math.round(webhookLagMs / 60000)} min (wa=${waId || 'n/a'}, area=${area})`,
        );
      }
      const createData = {
        area,
        phone,
        whatsapp_user_id: userId,
        contact_id: contactId,
        last_user_message_at: messageAt,
        last_message_at: messageAt,
        inbox_unread: true,
        whatsapp_phone_number_id: linePhoneNumberId,
        whatsapp_line_id: catalogLine?.id ?? null,
        status: 'bot',
        ...(waProfileName ? { wa_profile_name: waProfileName } : {}),
        ...(waUsername ? { wa_username: waUsername } : {}),
      };
      const updateData = {
        ...(canAttachPhone ? { phone } : {}),
        ...(canAttachUserId ? { whatsapp_user_id: userId } : {}),
        ...(contactId &&
        (!existing?.contact_id || existing.contact_id === contactId)
          ? { contact_id: contactId }
          : {}),
        ...(waProfileName ? { wa_profile_name: waProfileName } : {}),
        ...(waUsername ? { wa_username: waUsername } : {}),
        // last_user/last_message se aplican con GREATEST tras el update (webhooks atrasados).
        inbox_unread: true,
        archived: false,
        whatsapp_phone_number_id: linePhoneNumberId,
        ...(catalogLine ? { whatsapp_line_id: catalogLine.id } : {}),
        updated_at: now,
      };
      const conversation = existing
        ? await this.prisma.conversations.update({
            where: { id: existing.id },
            data: updateData,
            select: { id: true },
          })
        : catalogLine
          ? await this.prisma.conversations.upsert({
              where: userId
                ? {
                  whatsapp_line_id_whatsapp_user_id: {
                    whatsapp_line_id: catalogLine.id,
                    whatsapp_user_id: userId,
                  },
                }
                : {
                    whatsapp_line_id_phone: {
                      whatsapp_line_id: catalogLine.id,
                      phone: phone!,
                    },
                  },
              create: createData,
              update: updateData,
              select: { id: true },
            })
          : await this.prisma.conversations.create({
              data: createData,
              select: { id: true },
            });

      // GREATEST: un webhook atrasado no debe adelantar la ventana 24 h ni empujar el inbox.
      await this.prisma.$executeRaw`
        UPDATE conversations
        SET last_user_message_at = GREATEST(
              COALESCE(last_user_message_at, ${messageAt}::timestamptz),
              ${messageAt}::timestamptz
            ),
            last_message_at = GREATEST(last_message_at, ${messageAt}::timestamptz)
        WHERE id = ${conversation.id}
      `;

      try {
        await processInboundReferral(this.prisma, {
          area,
          conversationId: conversation.id,
          contactId,
          phone: from,
          msg: record,
        });
        const referral = (
          record as { referral?: { source_id?: string; ctwa_clid?: string } }
        ).referral;
        const sourceId =
          String(referral?.source_id || '').trim() ||
          (referral?.ctwa_clid
            ? `clid:${String(referral.ctwa_clid).slice(0, 120)}`
            : '');
        if (sourceId) {
          const origin = await this.leadsService.upsertOrigin({
            area,
            channel: 'meta_ctwa',
            external_id: `${sourceId}:${conversation.id}`,
            source_key: sourceId,
            payload: referral ?? record,
            phone,
            whatsapp_user_id: userId,
            conversation_id: conversation.id,
            contact: {
              phone,
              whatsapp_user_id: userId,
              name: waProfileName ?? undefined,
            },
          });
          if (origin.contact_id) {
            await this.prisma.meta_ctwa_ad_leads.updateMany({
              where: { conversation_id: conversation.id, contact_id: null },
              data: { contact_id: origin.contact_id },
            });
          }
        } else if (!sourceId && bodyText.trim()) {
          const attributedWeb = await this.maybeAttributeWebButtonOrigin({
            area,
            conversationId: conversation.id,
            phone,
            whatsappUserId: userId,
            bodyText,
            waProfileName,
          });
          // En Educación los enlaces de ONE los reconoce MALI ONE con el primer mensaje de la llegada.
          if (!attributedWeb && !isEducationAreaSlug(area)) {
            await this.maybeAttributeMaliOneLinkOrigin({
              area,
              conversationId: conversation.id,
              phone,
              whatsappUserId: userId,
              bodyText,
              waProfileName,
            });
          }
        }
      } catch (error) {
        this.logger.warn(
          `Meta ad referral failed: ${error instanceof Error ? error.message : error}`,
        );
      }

      const inboundPayload = {
        ...record,
        _mali_routing: {
          phone_number_id: linePhoneNumberId,
          whatsapp_user_id: userId,
          routing_source: source,
          known_db_area:
            areaByPhone && areaByPhone !== area ? areaByPhone : null,
          ...(waProfileName ? { wa_profile_name: waProfileName } : {}),
        },
      };

      try {
        const chatMessage = await this.prisma.chat_messages.create({
          data: {
            conversation_id: conversation.id,
            direction: 'inbound',
            wa_message_id: waId || null,
            body_text: bodyText.slice(0, 8000),
            message_type: messageType,
            raw_payload: inboundPayload as Prisma.InputJsonValue,
            is_ai: false,
            created_at: messageAt,
          },
        });
        saved += 1;

        if (phone || userId) {
          try {
            await this.leadsService.recordEducationOrganicOrigin({
              area,
              conversationId: conversation.id,
              contactId,
              phone,
              whatsappUserId: userId,
              name: waProfileName,
              seenAt: chatMessage.created_at,
              messageId: chatMessage.id,
            });
          } catch (error) {
            this.logger.warn(
              `Origen orgánico no registrado: ${error instanceof Error ? error.message : error}`,
            );
          }
        }

        // Educación → ONE: solo reinicia intentos con evidencia de vínculo al ciclo.
        void this.emitEducationInboundToOne({
          area,
          conversationId: conversation.id,
          messageId: waId || String(chatMessage.id),
          chatMessageId: chatMessage.id,
          occurredAt: messageAt,
          replyToWaMessageId: extractInboundReplyToWaMessageId(
            record as Record<string, unknown>,
          ),
        });

        await this.tryStoreInboundMedia({
          chatMessageId: chatMessage.id,
          msg: record,
          area,
          conversationId: conversation.id,
          phoneNumberId: linePhoneNumberId,
        });

        const buttonInfo = extractInboundButtonPayload(record);
        const flowResult = await this.flowsService.handleInbound({
          area,
          conversationId: conversation.id,
          phone: from,
          phoneNumberId: linePhoneNumberId,
          buttonPayload: buttonInfo?.payload ?? null,
        });
        // Prioridad: flujo activo/manejado > fuera de horario > IA
        if (flowResult.handled || flowResult.waiting) {
          continue;
        }

        const skipAi = await this.maybeOutsideHoursReply({
          area,
          conversationId: conversation.id,
          phone: from,
          phoneNumberId: linePhoneNumberId,
        });
        if (!skipAi) {
          await this.maybeAutoReplyWithAi({
            area,
            conversationId: conversation.id,
            messageType,
            phone: from,
            chatMessageId: chatMessage.id,
            userText: bodyText,
            phoneNumberId: linePhoneNumberId,
          });
        }
      } catch (error) {
        if (
          error instanceof Error &&
          'code' in error &&
          (error as { code?: string }).code === 'P2002'
        ) {
          continue;
        }
        throw error;
      }
    }

    if (saved > 0) {
      this.logger.log(`Webhook inbound guardado: area=${area}, saved=${saved}`);
    } else if (messages.length > 0) {
      this.logger.warn(
        `Webhook inbound: ningun mensaje insertado (area=${area}, count=${messages.length})`,
      );
    }
  }

  /**
   * Envía a ONE cada inbound de Educación. Sin evidencia del ciclo (reply a seguimiento /
   * opportunityId / waCycleId) va como ambiguo con el ciclo abierto del chat como candidato:
   * ONE lo aplica si el candidato es único.
   */
  private async emitEducationInboundToOne(input: {
    area: string;
    conversationId: number;
    messageId: string;
    chatMessageId: number;
    occurredAt: Date;
    replyToWaMessageId?: string | null;
  }): Promise<void> {
    if (!isEducationAttentionArea(input.area)) return;
    try {
      const writeArea = educationWriteArea(input.area);
      const cycle = await this.educationLeads.findOpenLeadForConversation(
        input.conversationId,
        writeArea,
      );
      const openCycles = cycle ? [cycle] : [];

      let followupCycleId: number | null = null;
      if (input.replyToWaMessageId) {
        const followup = await this.prisma.commercial_channel_outbox.findFirst({
          where: {
            OR: [
              { event_id: `wa.template.followup:${input.replyToWaMessageId}` },
              { event_id: `wa.campaign.send:${input.replyToWaMessageId}` },
            ],
          },
          select: { payload: true },
        });
        const payload = (followup?.payload ?? null) as {
          waCycleId?: unknown;
          opportunityId?: unknown;
        } | null;
        const fromPayload = Number(payload?.waCycleId ?? 0);
        if (Number.isInteger(fromPayload) && fromPayload > 0) {
          followupCycleId = fromPayload;
        }
      }

      const decided = resolveEducationInboundAttribution({
        replyToWaMessageId: input.replyToWaMessageId,
        followupCycleId,
        openCycleId: cycle?.id ?? null,
      });

      await this.oneChannelEvents.enqueue({
        eventId: `wa.message.inbound:${input.messageId}`,
        eventType:
          decided.attribution === 'clear'
            ? 'wa.message.inbound'
            : 'wa.message.ambiguous',
        occurredAt: input.occurredAt,
        payload: {
          waCycleId: decided.waCycleId ?? undefined,
          conversationId: input.conversationId,
          messageId: input.messageId,
          chatMessageId: input.chatMessageId,
          replyToWaMessageId: input.replyToWaMessageId ?? undefined,
          clearCycleLink: decided.clearCycleLink,
          attribution: decided.attribution,
          attributionReason: decided.reason,
          opportunityCandidates: openCycles.map((c) => c.id),
          preserveOwner: true,
        },
      });
    } catch (err) {
      this.logger.warn(
        `ONE inbound event: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  /** @returns true si atribuyó origen web_button */
  private async maybeAttributeWebButtonOrigin(input: {
    area: string;
    conversationId: number;
    phone: string | null;
    whatsappUserId: string | null;
    bodyText: string;
    waProfileName: string | null;
  }): Promise<boolean> {
    try {
      const matched = matchWebButtonWhatsapp(input.bodyText);
      if (!matched) return false;

      await this.leadsService.upsertOrigin({
        area: input.area,
        channel: 'web_button',
        external_id: `${matched.slug}:${input.conversationId}`,
        source_key: matched.slug,
        source_label: matched.source_label,
        conversation_id: input.conversationId,
        phone: input.phone,
        whatsapp_user_id: input.whatsappUserId,
        payload: {
          slug: matched.slug,
          match: matched.match,
          ...(matched.curso ? { curso: matched.curso } : {}),
        },
        contact: {
          phone: input.phone,
          whatsapp_user_id: input.whatsappUserId,
          name: input.waProfileName ?? undefined,
        },
      });
      return true;
    } catch (error) {
      this.logger.warn(
        `Atribución web_button falló: ${error instanceof Error ? error.message : error}`,
      );
      return false;
    }
  }

  private async maybeAttributeMaliOneLinkOrigin(input: {
    area: string;
    conversationId: number;
    phone: string | null;
    whatsappUserId: string | null;
    bodyText: string;
    waProfileName: string | null;
  }): Promise<void> {
    try {
      const catalog = await this.maliOneLinksCatalog.getCatalog();
      const matched = matchMaliOneWhatsappLink(input.bodyText, catalog);
      if (!matched) return;

      const primaryTag = matched.tags[0] ?? null;
      await this.leadsService.upsertOrigin({
        area: input.area,
        channel: 'mali_one_link',
        external_id: `${matched.slug}:${input.conversationId}`,
        source_key: matched.slug,
        source_label: primaryTag || matched.slug,
        conversation_id: input.conversationId,
        phone: input.phone,
        whatsapp_user_id: input.whatsappUserId,
        payload: {
          slug: matched.slug,
          tags: matched.tags,
          match: matched.match,
          ambiguous: matched.ambiguous,
          ...(matched.curso ? { curso: matched.curso } : {}),
          ...(matched.programa ? { programa: matched.programa } : {}),
          ...(matched.sede ? { sede: matched.sede } : {}),
        },
        contact: {
          phone: input.phone,
          whatsapp_user_id: input.whatsappUserId,
          name: input.waProfileName ?? undefined,
        },
      });
    } catch (error) {
      this.logger.warn(
        `Atribución mali_one_link falló: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  private async applyInboundReaction(
    area: string,
    conversationId: number,
    record: Record<string, unknown>,
  ): Promise<void> {
    const parsed = extractInboundReaction(record);
    if (!parsed) return;

    const target = await this.prisma.chat_messages.findFirst({
      where: {
        wa_message_id: parsed.targetWaMessageId,
        conversation_id: conversationId,
        conversations: { area },
      },
      select: { id: true, raw_payload: true },
    });
    if (!target) return;

    const nextPayload = setMessageReaction(target.raw_payload, {
      emoji: parsed.emoji,
      direction: 'inbound',
    });
    await this.prisma.chat_messages.update({
      where: { id: target.id },
      data: { raw_payload: nextPayload as Prisma.InputJsonValue },
    });
  }
}
