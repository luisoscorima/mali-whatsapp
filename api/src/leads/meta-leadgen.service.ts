import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  businessReadScope,
  normalizeArea,
  type BusinessArea,
} from '../config/areas';
import { META_SETTING_KEYS } from '../meta-settings/meta-settings.keys';
import {
  getStoredMetaRows,
  normalizeSecretValue,
} from '../meta-settings/meta-settings.store';
import { PrismaService } from '../prisma/prisma.service';
import {
  inferProgramKeyFromFormName,
  presentFormRoute,
  writeFormRoute,
} from './lead-form-area.util';
import { pickCursoFromAnswers } from './lead-curso.util';
import { leadOriginSegmentAccessWhere } from './lead-origin.util';
import {
  buildMetaFormLeadsExportBuffer,
  metaFormLeadsExportFilename,
} from './leads-export.util';
import { LeadsService } from './leads.service';
import { MaliOneChannelEventService } from './mali-one-channel-event.service';

const GRAPH_BASE = 'https://graph.facebook.com/v23.0';

type LeadgenField = { name?: string; values?: string[] };

type GraphLead = {
  id?: string;
  created_time?: string;
  ad_id?: string;
  ad_name?: string;
  /** Meta renombró adgroup → adset; Graph ya no acepta `adgroup_id` en fields. */
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  form_id?: string;
  field_data?: LeadgenField[];
  is_organic?: boolean;
  platform?: string;
  partner_name?: string;
  custom_disclaimer_responses?: unknown;
};

/** Campos Lead válidos en Graph v23 (no usar `adgroup_id`). */
const LEAD_GRAPH_FIELDS = [
  'created_time',
  'id',
  'ad_id',
  'ad_name',
  'adset_id',
  'adset_name',
  'campaign_id',
  'campaign_name',
  'form_id',
  'field_data',
  'is_organic',
  'platform',
  'partner_name',
  'custom_disclaimer_responses',
].join(',');

const GRAPH_AD_META_KEYS = [
  'ad_name',
  'adset_id',
  'adset_name',
  'campaign_id',
  'campaign_name',
  'platform',
  'is_organic',
  'partner_name',
  'custom_disclaimer_responses',
] as const;

function graphAdMeta(graph: GraphLead): Record<string, unknown> {
  const meta: Record<string, unknown> = {};
  for (const key of GRAPH_AD_META_KEYS) {
    const value = graph[key];
    if (value == null || value === '') continue;
    meta[key] = value;
  }
  return meta;
}

type GraphLeadgenForm = {
  id?: string;
  name?: string;
  status?: string;
};

@Injectable()
export class MetaLeadgenService {
  private readonly logger = new Logger(MetaLeadgenService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly oneEvents: MaliOneChannelEventService,
  ) {}

  private async getPageCredentials(area: string): Promise<{
    token: string;
    pageId: string;
  }> {
    const cache = getStoredMetaRows();
    const areaNorm = normalizeArea(area);
    const family = areaNorm ? businessReadScope(areaNorm).areas : [];
    const row =
      [areaNorm, ...family]
        .map((key) => cache[key])
        .find((candidate) => candidate?.[META_SETTING_KEYS.pageAccessToken]) ||
      cache[areaNorm] ||
      {};
    const global = cache.global || {};
    const token = normalizeSecretValue(
      row[META_SETTING_KEYS.pageAccessToken] ||
        global[META_SETTING_KEYS.pageAccessToken] ||
        process.env.META_PAGE_ACCESS_TOKEN ||
        '',
    );
    const pageId = String(
      row[META_SETTING_KEYS.pageId] ||
        global[META_SETTING_KEYS.pageId] ||
        process.env.META_PAGE_ID ||
        '',
    ).trim();
    if (!token) {
      throw new BadRequestException(
        'Falta meta.page_access_token para Lead Ads en esta área',
      );
    }
    return { token, pageId };
  }

  /** Credenciales opcionales (sync / nombre de form sin fallar si aún no hay token). */
  private peekPageCredentials(areaHint?: string): {
    token: string;
    pageId: string;
  } {
    const cache = getStoredMetaRows();
    const tryAreas = [
      ...(areaHint ? [normalizeArea(areaHint)] : []),
      'educacion',
      'educacion_ca',
      'educacion_ep',
      'global',
    ] as const;

    let token = '';
    let pageId = '';
    for (const key of tryAreas) {
      const row =
        key === 'global' ? cache.global || {} : cache[key] || {};
      if (!token) {
        token = normalizeSecretValue(
          row[META_SETTING_KEYS.pageAccessToken] || '',
        );
      }
      if (!pageId) {
        pageId = String(row[META_SETTING_KEYS.pageId] || '').trim();
      }
      if (token && pageId) break;
    }
    if (!token) {
      token = normalizeSecretValue(process.env.META_PAGE_ACCESS_TOKEN || '');
    }
    if (!pageId) {
      pageId = String(process.env.META_PAGE_ID || '').trim();
    }
    return { token, pageId };
  }

  private mapFieldData(fieldData: LeadgenField[] | undefined): {
    phone?: string;
    email?: string;
    dni?: string;
    name?: string;
    last_name?: string;
    curso?: string;
    raw: Record<string, string>;
  } {
    const raw: Record<string, string> = {};
    for (const f of fieldData ?? []) {
      const key = String(f.name ?? '')
        .trim()
        .toLowerCase();
      const value = String(f.values?.[0] ?? '').trim();
      if (key && value) raw[key] = value;
    }

    const norm = (s: string) =>
      s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

    const pick = (...keys: string[]) => {
      for (const k of keys) {
        if (raw[k]) return raw[k];
      }
      return undefined;
    };

    const pickMatch = (pred: (normKey: string) => boolean) => {
      for (const [k, v] of Object.entries(raw)) {
        if (pred(norm(k))) return v;
      }
      return undefined;
    };

    const phoneRaw =
      pick(
        'phone_number',
        'phone',
        'celular',
        'mobile',
        'teléfono',
        'telefono',
        'número_de_teléfono',
        'numero_de_telefono',
      ) ||
      pickMatch(
        (k) =>
          k.includes('telefono') ||
          k.includes('phone') ||
          k.includes('celular') ||
          k.includes('whatsapp'),
      );
    const phone = phoneRaw?.replace(/^p:/i, '').trim() || phoneRaw;

    const email =
      pick(
        'email',
        'correo',
        'e-mail',
        'correo_electrónico',
        'correo_electronico',
      ) || pickMatch((k) => k.includes('correo') || k.includes('email'));

    const fullName =
      pick(
        'full_name',
        'nombre',
        'first_name',
        'nombres',
        'nombre_y_apellidos',
        'nombre_y_apellido',
      ) ||
      pickMatch(
        (k) =>
          k.includes('nombre') &&
          (k.includes('apellido') || k === 'nombre' || k.includes('full_name')),
      );

    return {
      phone,
      email,
      dni:
        pick('dni', 'document_number', 'documento', 'national_id') ||
        pickMatch((k) => k.includes('dni') || k.includes('documento')),
      name: fullName,
      last_name: pick('last_name', 'apellidos', 'apellido'),
      curso: pickCursoFromAnswers(raw),
      raw,
    };
  }

  async fetchLeadFromGraph(
    leadgenId: string,
    token: string,
  ): Promise<GraphLead> {
    const url = new URL(`${GRAPH_BASE}/${encodeURIComponent(leadgenId)}`);
    url.searchParams.set('fields', LEAD_GRAPH_FIELDS);
    url.searchParams.set('access_token', token);
    const res = await fetch(url);
    const json = (await res.json()) as GraphLead & {
      error?: { message?: string };
    };
    if (!res.ok) {
      throw new BadRequestException(
        json.error?.message || `Graph error al leer lead ${leadgenId}`,
      );
    }
    return json;
  }

  private async fetchFormNameFromGraph(
    formId: string,
    token: string,
  ): Promise<string | null> {
    const url = new URL(`${GRAPH_BASE}/${encodeURIComponent(formId)}`);
    url.searchParams.set('fields', 'id,name');
    url.searchParams.set('access_token', token);
    const res = await fetch(url);
    const json = (await res.json()) as {
      id?: string;
      name?: string;
      error?: { message?: string };
    };
    if (!res.ok) {
      this.logger.warn(
        `Graph form name ${formId}: ${json.error?.message || res.status}`,
      );
      return null;
    }
    const name = String(json.name ?? '').trim();
    return name || null;
  }

  /**
   * Resuelve área para un Instant Form: ruta cacheada → Graph nombre + reglas → page_id → ti.
   */
  async resolveAreaForLeadgen(
    pageId: string,
    formId: string,
  ): Promise<BusinessArea> {
    const formIdNorm = String(formId ?? '').trim();
    if (!formIdNorm) {
      return normalizeArea(await this.resolveAreaForPage(pageId));
    }

    const existing = await this.prisma.meta_lead_form_routes.findUnique({
      where: { form_id: formIdNorm },
    });
    if (existing) {
      if (pageId && !existing.page_id) {
        await this.prisma.meta_lead_form_routes.update({
          where: { form_id: formIdNorm },
          data: { page_id: pageId, updated_at: new Date() },
        });
      }
      return normalizeArea(existing.area);
    }

    let formName: string | null = null;
    const { token } = this.peekPageCredentials();
    if (token) {
      formName = await this.fetchFormNameFromGraph(formIdNorm, token);
    }

    const placed = formName
      ? writeFormRoute('educacion', inferProgramKeyFromFormName(formName))
      : writeFormRoute(normalizeArea(await this.resolveAreaForPage(pageId)));

    await this.prisma.meta_lead_form_routes.upsert({
      where: { form_id: formIdNorm },
      create: {
        form_id: formIdNorm,
        area: placed.area,
        program_key: placed.program_key,
        form_name: formName,
        page_id: pageId || null,
        area_locked: false,
        last_synced_at: formName ? new Date() : null,
        updated_at: new Date(),
      },
      update: {
        form_name: formName ?? undefined,
        page_id: pageId || undefined,
        last_synced_at: formName ? new Date() : undefined,
        updated_at: new Date(),
      },
    });

    return placed.area;
  }

  async listFormRoutes(area?: string, operationalOnly = true) {
    const rows = await this.prisma.meta_lead_form_routes.findMany({
      where: {
        ...(area ? { area: normalizeArea(area) } : {}),
        ...(operationalOnly ? { is_operational: true } : {}),
      },
      orderBy: [{ area: 'asc' }, { form_name: 'asc' }, { form_id: 'asc' }],
    });
    return rows.map((row) => presentFormRoute(row));
  }

  async updateFormRoute(
    formId: string,
    body: { area?: string; category?: string | null; is_operational?: boolean },
  ) {
    const formIdNorm = String(formId ?? '').trim();
    if (!formIdNorm) throw new BadRequestException('form_id requerido');
    if (body.area === undefined && body.is_operational === undefined) {
      throw new BadRequestException('area o is_operational requerido');
    }
    const placed = body.area !== undefined ? writeFormRoute(body.area, body.category) : null;

    const existing = await this.prisma.meta_lead_form_routes.findUnique({
      where: { form_id: formIdNorm },
    });
    if (!existing) {
      throw new NotFoundException('Ruta de formulario no encontrada');
    }

    const updated = await this.prisma.meta_lead_form_routes.update({
      where: { form_id: formIdNorm },
      data: {
        ...(placed
          ? { area: placed.area, program_key: placed.program_key, area_locked: true }
          : {}),
        ...(typeof body.is_operational === 'boolean'
          ? { is_operational: body.is_operational }
          : {}),
        updated_at: new Date(),
      },
    });
    return presentFormRoute(updated);
  }

  async syncFormsFromGraph(areaHint?: string): Promise<{
    synced: number;
    created: number;
    updated: number;
    skipped_inactive: number;
    deleted: number;
  }> {
    const { token, pageId } = this.peekPageCredentials(areaHint);
    if (!token) {
      throw new BadRequestException(
        'Falta meta.page_access_token para sincronizar forms',
      );
    }
    if (!pageId) {
      throw new BadRequestException(
        'Falta meta.page_id para sincronizar forms de la Página',
      );
    }

    let synced = 0;
    let created = 0;
    let updated = 0;
    let skippedInactive = 0;
    let after: string | undefined;

    do {
      const url = new URL(
        `${GRAPH_BASE}/${encodeURIComponent(pageId)}/leadgen_forms`,
      );
      url.searchParams.set('fields', 'id,name,status');
      url.searchParams.set('access_token', token);
      url.searchParams.set('limit', '50');
      // Solo ACTIVE (Meta a veces ignora filtering; también filtramos abajo)
      url.searchParams.set(
        'filtering',
        JSON.stringify([
          { field: 'status', operator: 'EQUAL', value: 'ACTIVE' },
        ]),
      );
      if (after) url.searchParams.set('after', after);

      const res = await fetch(url);
      const json = (await res.json()) as {
        data?: GraphLeadgenForm[];
        paging?: { cursors?: { after?: string }; next?: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new BadRequestException(
          json.error?.message || `Error al listar leadgen_forms de ${pageId}`,
        );
      }

      for (const form of json.data ?? []) {
        const formId = String(form.id ?? '').trim();
        if (!formId) continue;
        const status = String(form.status ?? '')
          .trim()
          .toUpperCase();
        if (status && status !== 'ACTIVE') {
          skippedInactive += 1;
          continue;
        }
        const formName = String(form.name ?? '').trim() || null;
        const placed = writeFormRoute(
          'educacion',
          inferProgramKeyFromFormName(formName),
        );
        const existing = await this.prisma.meta_lead_form_routes.findUnique({
          where: { form_id: formId },
        });

        if (!existing) {
          await this.prisma.meta_lead_form_routes.create({
            data: {
              form_id: formId,
              area: placed.area,
              program_key: placed.program_key,
              form_name: formName,
              page_id: pageId,
              area_locked: false,
              is_operational: false,
              last_synced_at: new Date(),
              updated_at: new Date(),
            },
          });
          created += 1;
        } else {
          await this.prisma.meta_lead_form_routes.update({
            where: { form_id: formId },
            data: {
              form_name: formName ?? existing.form_name,
              page_id: pageId,
              ...(existing.area_locked
                ? {}
                : { area: placed.area, program_key: placed.program_key }),
              last_synced_at: new Date(),
              updated_at: new Date(),
            },
          });
          updated += 1;
        }
        synced += 1;
      }

      after = json.paging?.next ? json.paging?.cursors?.after : undefined;
    } while (after);

    // No borrar rutas ausentes: ACTIVE en Meta no significa "vigente para MALI"
    // y las rutas históricas siguen siendo necesarias para interpretar leads.
    const deleted = 0;

    return {
      synced,
      created,
      updated,
      skipped_inactive: skippedInactive,
      deleted,
    };
  }

  async ingestLeadgenId(params: {
    area: string;
    leadgenId: string;
    formId?: string;
    pageId?: string;
    adId?: string;
    adgroupId?: string;
  }): Promise<{
    contact_id: number | null;
    leadgen_id: string;
    created: boolean;
  }> {
    const area = normalizeArea(params.area);
    const leadgenId = String(params.leadgenId).trim();
    if (!leadgenId) throw new BadRequestException('leadgen_id requerido');

    const existing = await this.prisma.meta_leadgen_leads.findUnique({
      where: { leadgen_id: leadgenId },
    });
    if (existing) {
      return {
        contact_id: existing.contact_id,
        leadgen_id: leadgenId,
        created: false,
      };
    }

    const { token } = await this.getPageCredentials(area);
    const graph = await this.fetchLeadFromGraph(leadgenId, token);
    const mapped = this.mapFieldData(graph.field_data);
    const formId =
      String(params.formId || graph.form_id || '').trim() || 'unknown';

    const route = await this.prisma.meta_lead_form_routes.findUnique({
      where: { form_id: formId },
    });
    const formLabel = route?.form_name || formId;

    await this.prisma.meta_lead_forms.upsert({
      where: { area_form_id: { area, form_id: formId } },
      create: {
        area,
        form_id: formId,
        name: route?.form_name ?? null,
        page_id: params.pageId || null,
        lead_count: 0,
        updated_at: new Date(),
      },
      update: {
        page_id: params.pageId || undefined,
        name: route?.form_name ?? undefined,
        updated_at: new Date(),
      },
    });

    const placed = writeFormRoute(route?.area || area, route?.program_key);
    const adMeta = graphAdMeta(graph);
    const origin = await this.leads.upsertOrigin({
      area: placed.area,
      channel: 'meta_lead_form',
      external_id: leadgenId,
      source_key: formId,
      source_label: formLabel,
      program_slug: placed.program_key,
      payload: {
        field_data: graph.field_data,
        mapped: mapped.raw,
        ad_id: params.adId || graph.ad_id,
        form_id: formId,
        form_name: route?.form_name ?? null,
        ...(mapped.curso ? { curso: mapped.curso } : {}),
        ...(Object.keys(adMeta).length > 0 ? { meta: adMeta } : {}),
      },
      contact: {
        phone: mapped.phone,
        email: mapped.email,
        dni: mapped.dni,
        name: mapped.name,
        last_name: mapped.last_name,
        opt_in: true,
        opt_in_email: Boolean(mapped.email),
      },
    });

    const createdTime = graph.created_time
      ? new Date(graph.created_time)
      : new Date();

    await this.prisma.meta_leadgen_leads.create({
      data: {
        area,
        leadgen_id: leadgenId,
        form_id: formId,
        page_id: params.pageId || null,
        ad_id: params.adId || graph.ad_id || null,
        adgroup_id: params.adgroupId || graph.adset_id || null,
        field_data: (graph.field_data ?? null) as Prisma.InputJsonValue,
        raw: graph as Prisma.InputJsonValue,
        contact_id: origin.contact_id,
        contact_origin_id: origin.origin_id,
        created_time: createdTime,
        updated_at: new Date(),
      },
    });

    await this.prisma.meta_lead_forms.update({
      where: { area_form_id: { area, form_id: formId } },
      data: {
        lead_count: { increment: 1 },
        last_sync_at: new Date(),
        updated_at: new Date(),
      },
    });

    // Puente ONE: captación idempotente por leadgen_id (reintentos no duplican ciclo).
    void this.oneEvents.enqueue({
      eventId: `meta.leadgen:${leadgenId}`,
      eventType: 'meta.leadgen',
      originId: origin.origin_id,
      occurredAt: createdTime,
      payload: {
        externalId: leadgenId,
        category: placed.program_key === 'ca' || placed.area?.includes('_ca')
          ? 'ca'
          : placed.program_key === 'ep' || placed.area?.includes('_ep')
            ? 'ep'
            : 'general',
        name: mapped.name,
        lastName: mapped.last_name,
        phone: mapped.phone,
        email: mapped.email,
        interestCourse: mapped.curso,
        sourceLabel: `meta · ${formLabel}`,
        waContactId: origin.contact_id,
      },
    });

    return {
      contact_id: origin.contact_id,
      leadgen_id: leadgenId,
      created: true,
    };
  }

  async processPageLeadgenWebhook(
    body: Record<string, unknown>,
  ): Promise<number> {
    if (body.object !== 'page') return 0;
    const entries = Array.isArray(body.entry) ? body.entry : [];
    let ingested = 0;
    for (const entry of entries) {
      const pageId = String((entry as { id?: string })?.id ?? '').trim();
      const changes = Array.isArray(
        (entry as { changes?: unknown[] })?.changes,
      )
        ? ((
            entry as {
              changes: Array<{
                field?: string;
                value?: Record<string, unknown>;
              }>;
            }
          ).changes)
        : [];
      for (const change of changes) {
        if (change.field !== 'leadgen') continue;
        const value = change.value || {};
        const leadgenId = String(value.leadgen_id ?? '').trim();
        if (!leadgenId) continue;
        const formId = String(value.form_id ?? '').trim();
        const area = await this.resolveAreaForLeadgen(pageId, formId);
        try {
          await this.ingestLeadgenId({
            area,
            leadgenId,
            formId,
            pageId,
            adId: value.ad_id ? String(value.ad_id) : undefined,
            adgroupId: value.adset_id
              ? String(value.adset_id)
              : value.adgroup_id
                ? String(value.adgroup_id)
                : undefined,
          });
          ingested += 1;
        } catch (err) {
          this.logger.warn(
            `leadgen ingest failed ${leadgenId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
    }
    return ingested;
  }

  private async resolveAreaForPage(pageId: string): Promise<string> {
    if (!pageId) return 'ti';
    const rows = await this.prisma.app_settings.findMany({
      where: { key: META_SETTING_KEYS.pageId, value: pageId },
      select: { area: true },
    });
    if (rows.length === 1) return rows[0].area;
    if (rows.length > 1) return rows[0].area;
    return 'ti';
  }

  /** Completa campaña/anuncio en un lead que ya existe. No abre otro ingreso. */
  private async refreshStoredLead(graph: GraphLead): Promise<boolean> {
    const leadgenId = String(graph.id ?? '').trim();
    if (!leadgenId) return false;
    const row = await this.prisma.meta_leadgen_leads.findUnique({
      where: { leadgen_id: leadgenId },
      select: { id: true, contact_origin_id: true },
    });
    if (!row) return false;

    const meta = graphAdMeta(graph);
    await this.prisma.meta_leadgen_leads.update({
      where: { id: row.id },
      data: {
        raw: graph as Prisma.InputJsonValue,
        ...(graph.field_data
          ? { field_data: graph.field_data as Prisma.InputJsonValue }
          : {}),
        ...(graph.ad_id ? { ad_id: String(graph.ad_id) } : {}),
        ...(graph.adset_id ? { adgroup_id: String(graph.adset_id) } : {}),
        updated_at: new Date(),
      },
    });
    if (row.contact_origin_id) await this.mergeOriginMeta(row.contact_origin_id, meta);
    return true;
  }

  private async mergeOriginMeta(
    originId: number,
    meta: Record<string, unknown>,
  ): Promise<void> {
    if (!Object.keys(meta).length) return;
    const origin = await this.prisma.contact_origins.findUnique({
      where: { id: originId },
      select: { payload: true },
    });
    if (!origin) return;
    const base =
      origin.payload &&
      typeof origin.payload === 'object' &&
      !Array.isArray(origin.payload)
        ? { ...(origin.payload as Record<string, unknown>) }
        : {};
    const prev =
      base.meta && typeof base.meta === 'object' && !Array.isArray(base.meta)
        ? (base.meta as Record<string, unknown>)
        : {};
    base.meta = { ...prev, ...meta };
    await this.prisma.contact_origins.update({
      where: { id: originId },
      data: {
        payload: base as Prisma.InputJsonValue,
        updated_at: new Date(),
      },
    });
  }

  async backfillForm(
    area: string,
    formId: string,
  ): Promise<{ imported: number; refreshed: number }> {
    const formIdNorm = String(formId ?? '').trim();
    if (!formIdNorm) throw new BadRequestException('form_id requerido');

    const pageIdHint =
      this.peekPageCredentials(area).pageId ||
      (
        await this.prisma.meta_lead_form_routes.findUnique({
          where: { form_id: formIdNorm },
          select: { page_id: true },
        })
      )?.page_id ||
      '';

    const resolvedArea = await this.resolveAreaForLeadgen(
      pageIdHint,
      formIdNorm,
    );
    const { token } = await this.getPageCredentials(resolvedArea);
    let imported = 0;
    let refreshed = 0;
    let after: string | undefined;
    do {
      const url = new URL(
        `${GRAPH_BASE}/${encodeURIComponent(formIdNorm)}/leads`,
      );
      url.searchParams.set('fields', LEAD_GRAPH_FIELDS);
      url.searchParams.set('access_token', token);
      url.searchParams.set('limit', '50');
      if (after) url.searchParams.set('after', after);
      const res = await fetch(url);
      const json = (await res.json()) as {
        data?: GraphLead[];
        paging?: { cursors?: { after?: string }; next?: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new BadRequestException(
          json.error?.message || `Error bulk leads form ${formIdNorm}`,
        );
      }
      for (const lead of json.data ?? []) {
        const id = String(lead.id ?? '').trim();
        if (!id) continue;
        try {
          const leadFormId = String(lead.form_id || formIdNorm).trim();
          const already = await this.prisma.meta_leadgen_leads.findUnique({
            where: { leadgen_id: id },
            select: { id: true },
          });
          if (already) {
            if (await this.refreshStoredLead(lead)) refreshed += 1;
            continue;
          }
          const leadArea = await this.resolveAreaForLeadgen(
            pageIdHint,
            leadFormId,
          );
          const result = await this.ingestLeadgenId({
            area: leadArea,
            leadgenId: id,
            formId: leadFormId,
            pageId: pageIdHint || undefined,
            adId: lead.ad_id,
            adgroupId: lead.adset_id,
          });
          if (result.created) imported += 1;
        } catch (err) {
          this.logger.warn(
            `backfill skip ${id}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
      after = json.paging?.next ? json.paging?.cursors?.after : undefined;
    } while (after);

    return { imported, refreshed };
  }

  async listForms(area: string) {
    const scope = businessReadScope(area);
    const operationalRoutes = await this.prisma.meta_lead_form_routes.findMany({
      where: { area: { in: scope.areas }, is_operational: true },
      select: { form_id: true },
    });
    return this.prisma.meta_lead_forms.findMany({
      where: {
        area: { in: scope.areas },
        form_id: { in: operationalRoutes.map((route) => route.form_id) },
      },
      orderBy: { updated_at: 'desc' },
    });
  }

  async listFormLeads(
    area: string,
    opts: {
      formId?: string;
      formName?: string;
      q?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) {
    const scope = businessReadScope(area);
    const take = Math.min(Math.max(opts.limit ?? 25, 1), 200);
    const skip = Math.max(opts.offset ?? 0, 0);
    const formId = String(opts.formId ?? '').trim();
    const formNameQ = String(opts.formName ?? '').trim();
    const q = String(opts.q ?? '').trim();

    let formIdsFromName: string[] | undefined;
    if (formNameQ) {
      const [routes, forms] = await Promise.all([
        this.prisma.meta_lead_form_routes.findMany({
          where: {
            form_name: { contains: formNameQ, mode: 'insensitive' },
          },
          select: { form_id: true },
        }),
        this.prisma.meta_lead_forms.findMany({
          where: {
            area: { in: scope.areas },
            name: { contains: formNameQ, mode: 'insensitive' },
          },
          select: { form_id: true },
        }),
      ]);
      formIdsFromName = [
        ...new Set([
          ...routes.map((r) => r.form_id),
          ...forms.map((f) => f.form_id),
        ]),
      ];
      if (formIdsFromName.length === 0) {
        return { total: 0, items: [], limit: take, offset: skip };
      }
    }

    let formIdFilter: Prisma.StringFilter | string | { in: string[] } | undefined;
    if (formId && formIdsFromName) {
      if (!formIdsFromName.includes(formId)) {
        return { total: 0, items: [], limit: take, offset: skip };
      }
      formIdFilter = formId;
    } else if (formId) {
      formIdFilter = formId;
    } else if (formIdsFromName) {
      formIdFilter = { in: formIdsFromName };
    }

    const segmentScope = leadOriginSegmentAccessWhere();
    const where: Prisma.meta_leadgen_leadsWhereInput = {
      area: { in: scope.areas },
      ...(segmentScope ? { AND: [segmentScope] } : {}),
      ...(formIdFilter ? { form_id: formIdFilter } : {}),
      ...(q
        ? {
            OR: [
              { form_id: { contains: q } },
              { leadgen_id: { contains: q } },
              {
                contacts: {
                  name: { contains: q, mode: 'insensitive' },
                },
              },
              {
                contacts: {
                  last_name: { contains: q, mode: 'insensitive' },
                },
              },
              { contacts: { phone: { contains: q } } },
              {
                contacts: {
                  email: { contains: q, mode: 'insensitive' },
                },
              },
            ],
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.meta_leadgen_leads.count({ where }),
      this.prisma.meta_leadgen_leads.findMany({
        where,
        orderBy: { created_time: 'desc' },
        take,
        skip,
        include: {
          contacts: {
            select: {
              id: true,
              name: true,
              last_name: true,
              phone: true,
              email: true,
              dni: true,
              lead_status: true,
            },
          },
          contact_origins: {
            select: {
              channel: true,
              conversation_id: true,
              first_seen_at: true,
            },
          },
        },
      }),
    ]);

    const formIds = [...new Set(items.map((i) => i.form_id))];
    const nameByFormId = new Map<string, string>();
    if (formIds.length > 0) {
      const [routes, forms] = await Promise.all([
        this.prisma.meta_lead_form_routes.findMany({
          where: { form_id: { in: formIds } },
          select: { form_id: true, form_name: true },
        }),
        this.prisma.meta_lead_forms.findMany({
          where: { area: { in: scope.areas }, form_id: { in: formIds } },
          select: { form_id: true, name: true },
        }),
      ]);
      for (const f of forms) {
        if (f.name) nameByFormId.set(f.form_id, f.name);
      }
      for (const r of routes) {
        if (r.form_name) nameByFormId.set(r.form_id, r.form_name);
      }
    }

    const enriched = await this.leads.enrichLeadRowsWithChat(
      scope.canonicalArea,
      items.map((row) => ({
        ...row,
        form_name: nameByFormId.get(row.form_id) ?? null,
        channel: row.contact_origins?.channel ?? 'meta_lead_form',
        conversation_id: row.contact_origins?.conversation_id ?? null,
        first_seen_at:
          row.contact_origins?.first_seen_at ?? row.created_time ?? null,
      })),
    );
    const withCycleStatus = await this.leads.projectLeadStatusFromCycles(enriched);

    return {
      total,
      items: withCycleStatus.map((item) => ({
        ...item,
        contact_origins: item.contact_origins
          ? { ...item.contact_origins, conversation_id: item.conversation_id }
          : null,
      })),
      limit: take,
      offset: skip,
    };
  }

  async exportFormLeads(
    area: string,
    opts: { formId?: string; formName?: string; q?: string } = {},
  ): Promise<{ buffer: Buffer; filename: string }> {
    const scope = businessReadScope(area);
    const listed = await this.listFormLeads(area, {
      ...opts,
      limit: 5000,
      offset: 0,
    });
    const rows = listed.items.map((row) => {
      const contactName = row.contacts
        ? [row.contacts.name, row.contacts.last_name].filter(Boolean).join(' ')
        : '';
      return {
        contact_name: contactName,
        phone: row.contacts?.phone || '',
        email: row.contacts?.email || '',
        dni: row.contacts?.dni || '',
        lead_status: row.lead_status?.label || '',
        form_id: row.form_id,
        form_name: row.form_name || '',
        leadgen_id: row.leadgen_id,
        created_time: row.created_time
          ? new Date(row.created_time).toISOString()
          : '',
      };
    });
    return {
      buffer: buildMetaFormLeadsExportBuffer(rows),
      filename: metaFormLeadsExportFilename(scope.canonicalArea),
    };
  }

  async getLead(area: string, id: number) {
    const scope = businessReadScope(area);
    const row = await this.prisma.meta_leadgen_leads.findFirst({
      where: { id, area: { in: scope.areas } },
      include: {
        contacts: { include: { lead_status: true } },
        contact_origins: true,
      },
    });
    if (!row) throw new NotFoundException('Lead no encontrado');
    return row;
  }
}
