import {
  E164_NO_PLUS_REGEX,
  normalizePhone,
} from '../contacts/contacts-validation.utils';
import { isWhatsAppBsuid } from '../conversations/whatsapp-recipient.util';
import type { MetaWebhookContact } from './webhook.types';

export function extractInboundSenderIdentity(
  msg: Record<string, unknown>,
  contacts: MetaWebhookContact[] | undefined,
): { phone: string | null; userId: string | null; recipient: string } | null {
  const rawFrom = String(msg.from ?? '').trim();
  const userIdFromMessage = String(msg.from_user_id ?? '').trim();
  const matchingContact =
    contacts?.find(
      (contact) =>
        (userIdFromMessage && contact.user_id === userIdFromMessage) ||
        (rawFrom && contact.wa_id === rawFrom),
    ) ?? (contacts?.length === 1 ? contacts[0] : undefined);
  const rawPhone = /^\+?[0-9]+$/.test(rawFrom)
    ? rawFrom
    : String(matchingContact?.wa_id ?? '').trim();
  const normalizedPhone = /^\+?[0-9]+$/.test(rawPhone)
    ? normalizePhone(rawPhone)
    : '';
  const phone = E164_NO_PLUS_REGEX.test(normalizedPhone)
    ? normalizedPhone
    : null;
  const candidateUserId =
    userIdFromMessage || String(matchingContact?.user_id ?? '').trim() || rawFrom;
  const userId = isWhatsAppBsuid(candidateUserId) ? candidateUserId : null;
  const recipient = phone ?? userId;
  return recipient ? { phone, userId, recipient } : null;
}

/** Meta quita las tildes del nombre de cada pregunta del formulario. */
const FORM_FIELD_LABELS: Record<string, string> = {
  Name: 'Nombre',
  Email: 'Correo',
  'Nmero de WhatsApp': 'WhatsApp',
  'Qu cursos te interesan': 'Cursos de interés',
};

/** `screen_0_Qu_cursos_te_interesan_3` → pregunta 3 de la pantalla 0. */
function formFieldLabel(key: string, value: string): string {
  const name = key
    .replace(/^screen_\d+_/, '')
    .replace(/_?\d+$/, '')
    .replace(/_/g, ' ')
    .trim();
  if (name) return FORM_FIELD_LABELS[name] ?? name;
  // Pregunta sin nombre: se deduce del valor.
  if (value.includes('@')) return 'Correo';
  if (/^\+?[\d\s-]{6,}$/.test(value)) return 'Teléfono';
  return key === 'screen_0__0' ? 'Nombre' : 'Respuesta';
}

function formFieldValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map(formFieldValue).filter(Boolean).join(', ');
  }
  if (value == null || typeof value === 'object') return '';
  const text = String(value).trim();
  // Opción elegida: `2_Bailes_y_danzas`.
  return /^\d+_[^@]+$/.test(text)
    ? text.replace(/^\d+_/, '').replace(/_/g, ' ')
    : text;
}

/** Respuestas de un formulario de WhatsApp (`nfm_reply`), una por línea; null si no lo es. */
export function extractFormReplyText(msg: unknown): string | null {
  const reply = (
    msg as {
      interactive?: { nfm_reply?: { response_json?: unknown } };
    } | null
  )?.interactive?.nfm_reply;
  if (!reply) return null;
  let answers: unknown;
  try {
    answers = JSON.parse(String(reply.response_json ?? ''));
  } catch {
    return null;
  }
  if (!answers || typeof answers !== 'object') return null;
  // Meta no siempre manda las preguntas en orden: el número final lo da.
  const order = (key: string) => Number(/(\d+)$/.exec(key)?.[1] ?? 0);
  const screen = (key: string) => Number(/^screen_(\d+)_/.exec(key)?.[1] ?? 0);
  const lines = Object.entries(answers)
    .filter(([key]) => key !== 'flow_token' && key !== 'flow_id')
    .sort(([a], [b]) => screen(a) - screen(b) || order(a) - order(b))
    .map(([key, value]) => [key, formFieldValue(value)])
    .filter(([, value]) => value)
    .map(([key, value]) => `${formFieldLabel(key, value)}: ${value}`);
  return lines.length ? ['📋 Formulario', ...lines].join('\n') : null;
}

export function extractInboundMessagePreview(msg: Record<string, unknown>): {
  messageType: string;
  bodyText: string;
} {
  const type = String(msg?.type || 'unknown').trim();
  if (type === 'text') {
    const text = msg.text as { body?: string } | undefined;
    const body = String(text?.body ?? '').trim();
    return { messageType: 'text', bodyText: body || '(vacío)' };
  }
  if (type === 'image') {
    const image = msg.image as { caption?: string } | undefined;
    const cap = String(image?.caption ?? '').trim();
    return { messageType: 'image', bodyText: cap || '[Imagen]' };
  }
  if (type === 'video') {
    const video = msg.video as { caption?: string } | undefined;
    const cap = String(video?.caption ?? '').trim();
    return { messageType: 'video', bodyText: cap || '[Video]' };
  }
  if (type === 'document') {
    const document = msg.document as { filename?: string; caption?: string } | undefined;
    const fn = String(document?.filename ?? '').trim();
    const cap = String(document?.caption ?? '').trim();
    const parts = [fn, cap].filter(Boolean);
    return {
      messageType: 'document',
      bodyText: parts.length ? parts.join(' · ') : '[Documento]',
    };
  }
  if (type === 'audio') {
    const audio = msg.audio as { voice?: boolean } | undefined;
    const isVoice = audio?.voice === true;
    return {
      messageType: isVoice ? 'voice' : 'audio',
      bodyText: isVoice ? '[Nota de voz]' : '[Audio]',
    };
  }
  if (type === 'voice') return { messageType: 'voice', bodyText: '[Nota de voz]' };
  if (type === 'sticker') return { messageType: 'sticker', bodyText: '[Sticker]' };
  if (type === 'location') return { messageType: 'location', bodyText: '[Ubicación]' };
  if (type === 'contacts') return { messageType: 'contacts', bodyText: '[Contacto]' };
  if (type === 'button') {
    const button = msg.button as { text?: string } | undefined;
    const t = String(button?.text ?? '').trim();
    return { messageType: 'button', bodyText: t || '[Botón]' };
  }
  if (type === 'interactive') {
    const interactive = msg.interactive as {
      type?: string;
      button_reply?: { title?: string; id?: string };
      list_reply?: { title?: string; id?: string };
    } | undefined;
    const interactiveType = String(interactive?.type ?? '').trim();
    if (interactiveType === 'button_reply') {
      const t = String(interactive?.button_reply?.title ?? '').trim();
      return { messageType: 'interactive', bodyText: t || '[Botón]' };
    }
    if (interactiveType === 'list_reply') {
      const t = String(interactive?.list_reply?.title ?? '').trim();
      return { messageType: 'interactive', bodyText: t || '[Lista]' };
    }
    return {
      messageType: 'interactive',
      bodyText: extractFormReplyText(msg) ?? '[Interactivo]',
    };
  }
  if (type === 'reaction') {
    return { messageType: 'reaction', bodyText: '' };
  }
  return { messageType: type || 'unknown', bodyText: `[${type || 'mensaje'}]` };
}

/** Nombre de perfil WhatsApp del webhook Meta (`value.contacts[].profile.name`). */
export function extractInboundProfileName(
  contacts: MetaWebhookContact[] | undefined,
  senderId: string,
): string | null {
  if (!Array.isArray(contacts) || contacts.length === 0) return null;
  const id = String(senderId || '').trim();
  const matched = id
    ? contacts.find((c) => c?.wa_id === id || c?.user_id === id)
    : undefined;
  const entry = matched ?? (contacts.length === 1 ? contacts[0] : undefined);
  const name =
    String(entry?.profile?.name ?? '').trim() ||
    String(entry?.profile?.username ?? '').trim();
  return name || null;
}

export function extractInboundUsername(
  contacts: MetaWebhookContact[] | undefined,
  senderId: string,
): string | null {
  const entry = contacts?.find(
    (contact) => contact.wa_id === senderId || contact.user_id === senderId,
  ) ?? (contacts?.length === 1 ? contacts[0] : undefined);
  const username = String(entry?.profile?.username ?? '').trim().replace(/^@/, '');
  return username ? username.slice(0, 100) : null;
}

export function resolveInboundLinePhoneNumberId(
  value: { metadata?: { phone_number_id?: string } } | undefined,
  area: string | null,
  getAreaPhoneNumberId: (area: string) => string,
): string | null {
  const metaPid = String(value?.metadata?.phone_number_id ?? '').trim();
  if (metaPid) return metaPid;
  if (area) {
    const pid = String(getAreaPhoneNumberId(area) || '').trim();
    return pid || null;
  }
  return null;
}

/** Referencia a media en payload de webhook (Graph API). */
export function extractInboundMediaRef(
  msg: Record<string, unknown>,
): { mediaId: string } | null {
  const t = String(msg?.type || '').trim();
  const image = msg.image as { id?: string } | undefined;
  const video = msg.video as { id?: string } | undefined;
  const audio = msg.audio as { id?: string } | undefined;
  const voice = msg.voice as { id?: string } | undefined;
  const document = msg.document as { id?: string } | undefined;
  const sticker = msg.sticker as { id?: string } | undefined;
  if (t === 'image' && image?.id) return { mediaId: String(image.id) };
  if (t === 'video' && video?.id) return { mediaId: String(video.id) };
  if (t === 'audio' && audio?.id) return { mediaId: String(audio.id) };
  if (t === 'voice' && voice?.id) return { mediaId: String(voice.id) };
  if (t === 'document' && document?.id) return { mediaId: String(document.id) };
  if (t === 'sticker' && sticker?.id) return { mediaId: String(sticker.id) };
  return null;
}

/**
 * Payload estable de botón (plantilla QUICK_REPLY o reply interactivo de sesión).
 * Preferir `payload` / `button_reply.id` sobre el título visible.
 */
export function extractInboundButtonPayload(
  msg: Record<string, unknown>,
): { payload: string; title: string } | null {
  const type = String(msg?.type || '').trim();
  if (type === 'button') {
    const button = msg.button as { text?: string; payload?: string } | undefined;
    const title = String(button?.text ?? '').trim();
    const payload = String(button?.payload ?? '').trim() || title;
    if (!payload) return null;
    return { payload, title: title || payload };
  }
  if (type === 'interactive') {
    const interactive = msg.interactive as {
      type?: string;
      button_reply?: { title?: string; id?: string };
      list_reply?: { title?: string; id?: string };
    } | undefined;
    const interactiveType = String(interactive?.type ?? '').trim();
    if (interactiveType === 'button_reply') {
      const title = String(interactive?.button_reply?.title ?? '').trim();
      const payload =
        String(interactive?.button_reply?.id ?? '').trim() || title;
      if (!payload) return null;
      return { payload, title: title || payload };
    }
    if (interactiveType === 'list_reply') {
      const title = String(interactive?.list_reply?.title ?? '').trim();
      const payload =
        String(interactive?.list_reply?.id ?? '').trim() || title;
      if (!payload) return null;
      return { payload, title: title || payload };
    }
  }
  return null;
}

/**
 * Hora real del mensaje según Meta (segundos Unix en `timestamp`).
 * La ventana 24 h de Cloud API usa esta hora, no cuándo llegó el webhook.
 */
export function parseWhatsAppInboundTimestamp(
  msg: Record<string, unknown>,
  nowMs: number = Date.now(),
): Date | null {
  const raw = String(msg.timestamp ?? '').trim();
  if (!/^\d+$/.test(raw)) return null;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const ms = seconds * 1000;
  // Rechazar futuro absurdo (skew de reloj > 5 min) o timestamps inválidos.
  if (ms > nowMs + 5 * 60 * 1000) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date;
}
