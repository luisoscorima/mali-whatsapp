import type { Prisma } from '@prisma/client';
import {
  isWithinUserServiceWindow,
  latestCustomerActivity,
} from '../campaigns/campaign-conversation-window.util';
import { educationWriteArea } from '../config/education-scope';
import {
  getWhatsAppCredentialsForArea,
  WhatsAppSendNotAttemptedError,
} from '../templates/whatsapp-meta.util';
import { normalizeWhatsAppRecipient } from './whatsapp-recipient.util';

export const SERVICE_WINDOW_CLOSED =
  'Ventana de 24 h cerrada: usa una plantilla aprobada o espera un nuevo mensaje del usuario.';

function findSendConversation(
  db: Pick<Prisma.TransactionClient, 'conversations'>,
  conversationId: number,
) {
  return db.conversations.findUnique({
    where: { id: conversationId },
    select: {
      phone: true,
      whatsapp_user_id: true,
      last_user_message_at: true,
      last_user_call_at: true,
      whatsapp_phone_number_id: true,
      whatsapp_line: { select: { phone_number_id: true } },
    },
  });
}

function isConversationRecipient(
  chat: { phone: string | null; whatsapp_user_id: string | null },
  recipient: string,
): boolean {
  const address = normalizeWhatsAppRecipient(recipient);
  return Boolean(address) &&
    [chat.phone, chat.whatsapp_user_id].some((id) => normalizeWhatsAppRecipient(id) === address);
}

export async function requireConversationServiceWindow(
  db: Pick<Prisma.TransactionClient, 'conversations'>,
  conversationId: number,
  requestedLine: string | null | undefined,
  recipient: string,
): Promise<string> {
  const chat = await findSendConversation(db, conversationId);
  const line =
    chat?.whatsapp_line?.phone_number_id ?? chat?.whatsapp_phone_number_id;
  if (
    !chat ||
    !line ||
    (requestedLine && line !== requestedLine) ||
    !isConversationRecipient(chat, recipient) ||
    !isWithinUserServiceWindow(latestCustomerActivity(chat))
  ) {
    throw new WhatsAppSendNotAttemptedError(SERVICE_WINDOW_CLOSED);
  }
  return line;
}

export function whatsappConsentData(
  value: boolean | undefined,
  source: string,
  reference?: string,
) {
  const evidence = reference?.trim() || null;
  return value === undefined || (value && !evidence)
    ? {}
    : {
        opt_in: value,
        whatsapp_opt_in_at: value ? new Date() : null,
        whatsapp_opt_in_source: source,
        whatsapp_opt_in_evidence: evidence,
      };
}

export async function requireEligibleWhatsAppTemplate(
  db: Pick<
    Prisma.TransactionClient,
    | 'contacts'
    | 'conversations'
    | 'whatsapp_lines'
    | 'whatsapp_templates'
    | 'whatsapp_marketing_preferences'
  >,
  input: {
    area: string;
    phoneNumberId?: string | null;
    recipient: string;
    contactId?: number | null;
    allowExistingCampaignOptIn?: boolean;
    conversationId?: number;
    name: string;
    language: string;
    templateId?: number;
  },
): Promise<string> {
  const chat = input.conversationId
    ? await findSendConversation(db, input.conversationId)
    : null;
  const chatLine = chat?.whatsapp_line?.phone_number_id ?? chat?.whatsapp_phone_number_id;
  if (input.conversationId && (
    !chat || !chatLine ||
    (input.phoneNumberId && input.phoneNumberId !== chatLine) ||
    !isConversationRecipient(chat, input.recipient)
  )) {
    throw new WhatsAppSendNotAttemptedError(
      'El destinatario o la línea cambió. Prepara una plantilla para el chat actual.',
    );
  }
  const lineId =
    input.phoneNumberId ||
    chatLine ||
    getWhatsAppCredentialsForArea(input.area).phoneNumberId;
  const line =
    lineId &&
    (await db.whatsapp_lines.findUnique({
      where: { phone_number_id: lineId },
      select: { active: true, waba_id: true },
    }));
  if (!line || !line.active) {
    throw new WhatsAppSendNotAttemptedError(
      'Línea de WhatsApp no disponible para enviar la plantilla.',
    );
  }
  const template = await db.whatsapp_templates.findFirst({
    where: {
      ...(input.templateId ? { id: input.templateId } : {}),
      area: input.area,
      name: input.name,
      language: input.language,
      active: true,
      status: 'APPROVED',
      whatsapp_waba_id: line.waba_id,
    },
    select: { category: true },
  });
  if (!template) {
    throw new WhatsAppSendNotAttemptedError(
      'La plantilla ya no está aprobada y activa para esta línea.',
    );
  }

  const recipient = normalizeWhatsAppRecipient(input.recipient);
  const selectContact = {
    opt_in: true,
    whatsapp_opt_in_at: true,
    active: true,
    phone: true,
    whatsapp_user_id: true,
  } as const;
  const contact = input.contactId
    ? await db.contacts.findUnique({
        where: { id: input.contactId },
        select: selectContact,
      })
    : input.allowExistingCampaignOptIn && recipient
      ? await db.contacts.findFirst({
          where: {
            area: educationWriteArea(input.area),
            active: true,
            OR: [{ phone: recipient }, { whatsapp_user_id: recipient }],
          },
          select: selectContact,
        })
      : null;
  const identities = [contact?.phone, contact?.whatsapp_user_id]
    .map(normalizeWhatsAppRecipient)
    .filter(Boolean);
  const verifiedContact =
    contact?.active && identities.includes(recipient) ? contact : null;
  const category = String(template.category).toUpperCase();
  if (category === 'MARKETING') {
    const preference = await db.whatsapp_marketing_preferences.findFirst({
      where: {
        phone_number_id: lineId,
        recipient: { in: verifiedContact ? identities : [recipient] },
      },
      orderBy: [{ observed_at: 'desc' }, { enabled: 'asc' }],
      select: { enabled: true },
    });
    if (preference?.enabled === false) {
      throw new WhatsAppSendNotAttemptedError(
        'El usuario pidió dejar de recibir marketing por WhatsApp.',
      );
    }
  }
  if (
    verifiedContact?.opt_in &&
    (verifiedContact.whatsapp_opt_in_at || input.allowExistingCampaignOptIn)
  ) {
    return lineId;
  }

  // Una plantilla de utilidad desde el inbox puede responder a la solicitud en curso.
  if (chat && category === 'UTILITY' && isWithinUserServiceWindow(latestCustomerActivity(chat))) {
    return lineId;
  }
  throw new WhatsAppSendNotAttemptedError(
    input.allowExistingCampaignOptIn
      ? 'El contacto no tiene opt-in vigente para recibir la campaña de WhatsApp.'
      : 'El contacto no tiene un consentimiento de WhatsApp acreditado para este envío.',
  );
}
