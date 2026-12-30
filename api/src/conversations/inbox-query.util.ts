import { Prisma } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { segmentDefinitionCategorySql } from '../config/category-scope';
import { readSessionWindowMs } from '../campaigns/campaign-conversation-window.util';
import type { SegmentListFilter } from '../contacts/contacts.types';
import {
  addDaysYmd,
  getReportDisplayTimeZone,
  isYmdDate,
  todayYmdInDisplayTz,
} from '../reports/report-date-range.util';
import type {
  InboxChatFilter,
  InboxDateRangeMode,
  InboxWindowMaxFilter,
} from './conversations.types';

export const INBOX_WINDOW_MAX_BUCKETS = [0, 2, 6, 12, 24] as const;

export function parseInboxChatFilter(raw?: string): InboxChatFilter {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  // Legacy: «Nuevo» se unificó en «Sin asignar».
  if (value === 'new') return 'unassigned';
  if (
    value === 'unread' ||
    value === 'bot' ||
    value === 'human' ||
    value === 'mine' ||
    value === 'unassigned' ||
    value === 'unanswered' ||
    value === 'archived' ||
    value === 'archived_auto' ||
    value === 'archived_manual'
  ) {
    return value;
  }
  return 'all';
}

/** Vista Archivados (todos / auto / manual). */
export function isArchivedChatFilter(chat: InboxChatFilter): boolean {
  return (
    chat === 'archived' ||
    chat === 'archived_auto' ||
    chat === 'archived_manual'
  );
}

/** Buckets ≤Nh restantes (ceil de la UI); 0 = ventana vencida. null = sin filtro. */
export function parseInboxWindowMaxFilter(raw?: string): InboxWindowMaxFilter {
  const n = Number(String(raw ?? '').trim() || NaN);
  if (
    INBOX_WINDOW_MAX_BUCKETS.includes(
      n as (typeof INBOX_WINDOW_MAX_BUCKETS)[number],
    )
  ) {
    return n as InboxWindowMaxFilter;
  }
  return null;
}

/** Ids de líneas WhatsApp (`line` repetido). Vacío = sin filtro. */
export function parseInboxLineFilter(raw?: string | string[]): number[] {
  const ids = parseSegmentQueryParam(raw).flatMap((value) => value.split(',')).map(Number);
  return [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 100);
}

/**
 * Chats con ventana abierta y horas restantes (ceil) ≤ maxHours.
 * remainingMs = sessionWindow - (now - last_user) ∈ (0, maxHours·1h].
 * Con 0: el último mensaje del cliente ya superó la ventana.
 */
export function buildWindowMaxFilterSql(
  windowMax: InboxWindowMaxFilter,
): Prisma.Sql {
  if (windowMax == null) return Prisma.empty;
  const sessionWindowMs = readSessionWindowMs();
  if (windowMax === 0) {
    return Prisma.sql` AND c.last_user_message_at <= NOW() - (${sessionWindowMs}::bigint * INTERVAL '1 millisecond')`;
  }
  const maxRemainingMs = windowMax * 60 * 60 * 1000;
  const minAgeMs = Math.max(0, sessionWindowMs - maxRemainingMs);
  return Prisma.sql` AND c.last_user_message_at IS NOT NULL
    AND c.last_user_message_at > NOW() - (${sessionWindowMs}::bigint * INTERVAL '1 millisecond')
    AND c.last_user_message_at <= NOW() - (${minAgeMs}::bigint * INTERVAL '1 millisecond')`;
}

export function buildLineFilterSql(lineIds: number[]): Prisma.Sql {
  if (!lineIds.length) return Prisma.empty;
  return Prisma.sql` AND c.whatsapp_line_id IN (${Prisma.join(lineIds)})`;
}

/** YYYY-MM-DD válido o null. */
export function parseInboxDateParam(raw?: string): string | null {
  const value = String(raw ?? '').trim();
  if (!isYmdDate(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? value
    : null;
}

/** Días inclusivos de actividad reciente cuando la bandeja no trae fechas. */
export const INBOX_DEFAULT_ACTIVITY_DAYS = 15;

/** Ventana por defecto al buscar (sin `range=all` ni from/to). */
export const INBOX_SEARCH_ACTIVITY_DAYS = 30;

/** Mín. caracteres para buscar en cuerpo de mensajes (texto). */
export const INBOX_SEARCH_MESSAGES_MIN_CHARS = 4;

/** Mín. dígitos para buscar en cuerpo cuando el término es solo teléfono. */
export const INBOX_SEARCH_MESSAGES_MIN_DIGITS = 3;

export function defaultInboxActivityFromYmd(): string {
  return addDaysYmd(todayYmdInDisplayTz(), -(INBOX_DEFAULT_ACTIVITY_DAYS - 1));
}

export function defaultInboxSearchFromYmd(): string {
  return addDaysYmd(todayYmdInDisplayTz(), -(INBOX_SEARCH_ACTIVITY_DAYS - 1));
}

/** ¿El término alcanza para pegarle a chat_messages? */
export function inboxSearchMayScanMessages(
  searchQ: string,
  includeMessagesFlag: boolean,
): boolean {
  if (!includeMessagesFlag) return false;
  const trimmed = String(searchQ ?? '').trim();
  if (!trimmed) return false;
  const digitsOnly = trimmed.replace(/\D/g, '');
  const compact = trimmed.replace(/[\s\-()+]/g, '');
  const isPhoneQuery = digitsOnly.length > 0 && compact === digitsOnly;
  if (isPhoneQuery) return digitsOnly.length >= INBOX_SEARCH_MESSAGES_MIN_DIGITS;
  return trimmed.length >= INBOX_SEARCH_MESSAGES_MIN_CHARS;
}

/**
 * Sin rango explícito: últimos 15 días (+ no leídos antiguos), o 30 al buscar.
 * `range=7d` y `range=30d` aplican períodos relativos. `range=all` abarca todo el historial.
 */
export function resolveInboxDateFilter(input: {
  searchQ: string;
  from: string | null;
  to: string | null;
  range?: string;
}): {
  range: InboxDateRangeMode;
  appliedFrom: string | null;
  appliedTo: string | null;
  includeUnreadOutside: boolean;
} {
  if (input.from || input.to) {
    return {
      range: 'custom',
      appliedFrom: input.from,
      appliedTo: input.to,
      includeUnreadOutside: false,
    };
  }
  if (input.range === 'all') {
    return {
      range: 'all',
      appliedFrom: null,
      appliedTo: null,
      includeUnreadOutside: false,
    };
  }
  if (input.range === '7d' || input.range === '30d') {
    const days = input.range === '7d' ? 7 : 30;
    return {
      range: input.range,
      appliedFrom: addDaysYmd(todayYmdInDisplayTz(), -(days - 1)),
      appliedTo: null,
      includeUnreadOutside: false,
    };
  }
  // Personalizado sin fechas aún: misma ventana por defecto, pero la UI sigue en custom.
  if (input.range === 'custom') {
    if (input.searchQ) {
      return {
        range: 'custom',
        appliedFrom: defaultInboxSearchFromYmd(),
        appliedTo: null,
        includeUnreadOutside: false,
      };
    }
    return {
      range: 'custom',
      appliedFrom: defaultInboxActivityFromYmd(),
      appliedTo: null,
      includeUnreadOutside: true,
    };
  }
  if (input.searchQ) {
    return {
      range: 'default',
      appliedFrom: defaultInboxSearchFromYmd(),
      appliedTo: null,
      includeUnreadOutside: false,
    };
  }
  return {
    range: 'default',
    appliedFrom: defaultInboxActivityFromYmd(),
    appliedTo: null,
    includeUnreadOutside: true,
  };
}

/**
 * Filtra por día calendario de `last_message_at` en DISPLAY_TIMEZONE.
 * Rango inclusivo; extremos opcionales. Con `includeUnreadOutside`, un no leído
 * antiguo sigue en la lista.
 */
export function buildLastMessageDateRangeSql(
  fromYmd: string | null,
  toYmd: string | null,
  includeUnreadOutside = false,
): Prisma.Sql {
  if (!fromYmd && !toYmd) return Prisma.empty;
  const tz = getReportDisplayTimeZone();
  const parts: Prisma.Sql[] = [Prisma.sql`c.last_message_at IS NOT NULL`];
  if (fromYmd) {
    parts.push(
      Prisma.sql`c.last_message_at >= (${fromYmd}::date::timestamp AT TIME ZONE ${tz})`,
    );
  }
  if (toYmd) {
    parts.push(
      Prisma.sql`c.last_message_at < ((${toYmd}::date + 1)::timestamp AT TIME ZONE ${tz})`,
    );
  }
  const windowSql = Prisma.join(parts, ' AND ');
  if (!includeUnreadOutside) {
    return Prisma.sql` AND ${windowSql}`;
  }
  return Prisma.sql` AND ((${windowSql}) OR c.inbox_unread = TRUE)`;
}

export function parseSegmentQueryParam(
  raw: string | string[] | undefined,
): string[] {
  if (!raw) return [];
  return (Array.isArray(raw) ? raw : [raw])
    .map((item) => String(item ?? '').trim())
    .filter(Boolean);
}

export type InboxSegmentFilter = SegmentListFilter & {
  ids?: number[];
  categories?: string[] | null;
  excludeIds?: number[];
  excludeSlugs?: string[];
  /** Asesor del chat; 0 = sin asignar. */
  assignees?: InboxIdFilter;
  /** Estado del lead (en Educación, el del ciclo abierto del programa de la línea); 0 = sin estado. */
  statuses?: InboxIdFilter;
};

export type InboxIdFilter = { include: number[]; exclude: number[] };

/** Ids a incluir o excluir (repetidos o separados por coma). Un id en las dos listas queda solo incluido. */
export function parseInboxIdFilter(
  include: string | string[] | undefined,
  exclude: string | string[] | undefined,
): InboxIdFilter | undefined {
  const ids = (raw: string | string[] | undefined) =>
    [...new Set(parseSegmentQueryParam(raw).flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean))]
      .slice(0, 100)
      .map((value) => {
        if (!/^(0|[1-9][0-9]{0,8})$/.test(value)) throw new BadRequestException('Filtro de asesor o estado inválido');
        return Number(value);
      });
  const included = ids(include);
  const excluded = ids(exclude).filter((id) => !included.includes(id));
  return included.length || excluded.length ? { include: included, exclude: excluded } : undefined;
}

/** Misma regla que el estado que muestra la lista de chats. */
const INBOX_LEAD_STATUS_SQL = Prisma.sql`(CASE WHEN ct.area IN ('educacion', 'educacion_ca', 'educacion_ep') THEN (
    SELECT elc.lead_status_id FROM education_lead_cycles elc
    WHERE elc.person_id = ct.person_id AND elc.closed_at IS NULL
      AND elc.program_id IS NOT DISTINCT FROM (SELECT wl.program_id FROM whatsapp_lines wl WHERE wl.id = c.whatsapp_line_id)
      AND (elc.program_id IS NOT NULL OR elc.area = 'educacion')
    ORDER BY elc.started_at DESC, elc.id DESC LIMIT 1
  ) ELSE ct.lead_status_id END)`;

function idFilterSql(expr: Prisma.Sql, filter: InboxIdFilter | undefined): Prisma.Sql {
  if (!filter) return Prisma.empty;
  const include = filter.include.length
    ? Prisma.sql` AND COALESCE(${expr}, 0) = ANY(${filter.include}::int[])`
    : Prisma.empty;
  const exclude = filter.exclude.length
    ? Prisma.sql` AND COALESCE(${expr}, 0) <> ALL(${filter.exclude}::int[])`
    : Prisma.empty;
  return Prisma.sql`${include}${exclude}`;
}

export function parseInboxSegmentFilter(
  raw: string[],
  options: Array<{ id: number; slug: string }>,
  categories: string[] | null,
): InboxSegmentFilter {
  const ids: number[] = [];
  const slugs: string[] = [];
  let includeNone = false;
  for (const token of new Set(raw)) {
    if (token === '__none__') {
      includeNone = true;
      continue;
    }
    if (/^id:[1-9][0-9]*$/.test(token)) {
      const id = Number(token.slice(3));
      if (
        !Number.isSafeInteger(id) ||
        !options.some((option) => option.id === id)
      )
        throw new BadRequestException(
          'El segmento no pertenece al área o categorías seleccionadas',
        );
      ids.push(id);
    } else if (options.some((option) => option.slug === token))
      slugs.push(token);
    else
      throw new BadRequestException('Segmento desconocido para esta selección');
  }
  return { ids, slugs, includeNone, categories };
}

/** Misma validación que la inclusión. «Sin segmento» no se excluye: esos contactos siguen en la lista. */
export function parseInboxExcludeSegmentFilter(
  raw: string[],
  options: Array<{ id: number; slug: string }>,
  categories: string[] | null,
): InboxSegmentFilter {
  if (raw.includes('__none__')) {
    throw new BadRequestException('No se puede excluir contactos sin segmento');
  }
  return parseInboxSegmentFilter(raw, options, categories);
}

function segmentMembershipSql(
  filter: InboxSegmentFilter,
  conversation: boolean,
  selected: boolean,
): Prisma.Sql {
  const selection = selected
    ? Prisma.sql`AND (sd.id = ANY(${filter.ids ?? []}::int[]) OR sd.slug = ANY(${filter.slugs}::varchar[]))`
    : Prisma.empty;
  const line = conversation
    ? Prisma.sql`AND EXISTS (
    SELECT 1 FROM conversations seg_conv
    LEFT JOIN whatsapp_lines seg_line ON seg_line.id = seg_conv.whatsapp_line_id
    WHERE seg_conv.id = c.id AND (
      (seg_line.program_id IS NOT NULL AND sd.program_id = seg_line.program_id)
      OR (seg_line.program_id IS NULL AND NULLIF(BTRIM(seg_line.program_key), '') IS NOT NULL
        AND EXISTS (SELECT 1 FROM business_programs bp WHERE bp.id = sd.program_id AND bp.slug = BTRIM(seg_line.program_key)))
      OR ((seg_line.id IS NULL OR (seg_line.program_id IS NULL AND COALESCE(BTRIM(seg_line.program_key), '') = '')) AND sd.program_id IS NULL)
    )
  )`
    : Prisma.empty;
  return Prisma.sql`EXISTS (
    SELECT 1 FROM contact_segments csf
    JOIN segment_definitions sd ON sd.area = csf.area AND sd.slug = csf.segment_slug
      AND sd.program_id IS NOT DISTINCT FROM csf.program_id
    WHERE csf.contact_id = ct.id AND csf.area = ct.area
      AND ${segmentDefinitionCategorySql(filter.categories ?? null)}
      ${selection} ${line}
  )`;
}

function excludeMembershipSql(
  filter: InboxSegmentFilter,
  conversation: boolean,
): Prisma.Sql | null {
  const ids = filter.excludeIds ?? [];
  const slugs = filter.excludeSlugs ?? [];
  if (!ids.length && !slugs.length) return null;
  return segmentMembershipSql(
    {
      ids,
      slugs,
      includeNone: false,
      categories: filter.categories ?? null,
    },
    conversation,
    true,
  );
}

function buildSegmentSql(
  filter: InboxSegmentFilter,
  conversation: boolean,
): Prisma.Sql {
  const clauses: Prisma.Sql[] = [];
  if (filter.slugs.length || filter.ids?.length)
    clauses.push(segmentMembershipSql(filter, conversation, true));
  if (filter.includeNone)
    clauses.push(
      Prisma.sql`NOT ${segmentMembershipSql(filter, conversation, false)}`,
    );
  const include = clauses.length
    ? Prisma.sql` AND (${Prisma.join(clauses, ' OR ')})`
    : Prisma.empty;
  const exclude = excludeMembershipSql(filter, conversation);
  if (!exclude) return include;
  return Prisma.sql`${include} AND NOT ${exclude}`;
}

export function buildConversationSegmentSql(
  filter: InboxSegmentFilter,
): Prisma.Sql {
  return Prisma.sql`${buildSegmentSql(filter, true)}${idFilterSql(Prisma.sql`c.assigned_user_id`, filter.assignees)}${idFilterSql(INBOX_LEAD_STATUS_SQL, filter.statuses)}`;
}
export function buildContactSegmentSql(filter: InboxSegmentFilter): Prisma.Sql {
  return buildSegmentSql(filter, false);
}
