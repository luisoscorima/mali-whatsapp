import {
  BUSINESS_AREAS,
  isValidBusinessArea,
  normalizeArea,
  type BusinessArea,
} from '../config/areas';
import { META_SETTING_KEYS } from './meta-settings.keys';
import { decryptMetaToken } from './credential-vault.util';

export type WhatsAppCredentials = {
  token: string;
  phoneNumberId: string;
  area: BusinessArea;
};

export type WhatsAppLineCatalogRow = {
  /** Includes inactive rows to prevent legacy settings from resurrecting them. */
  active?: boolean;
  id: number;
  phoneNumberId: string;
  displayPhoneNumber: string | null;
  legacyArea: string | null;
  canonicalArea: string;
  programId: number | null;
  programKey: string | null;
  isDefault: boolean;
  wabaId: string;
  credentialSource: string | null;
  credentialRef: string | null;
  encryptedToken: string | null;
};

export type ResolvedWhatsAppLine = WhatsAppCredentials & {
  id: number;
  displayPhoneNumber: string | null;
  legacyArea: string | null;
  canonicalArea: string;
  programId: number | null;
  programKey: string | null;
  isDefault: boolean;
  wabaId: string;
};

const ENV_BY_AREA: Record<
  BusinessArea,
  { token: string; phone: string; waba: string }
> = {
  ti: {
    token: 'WHATSAPP_TOKEN_TI',
    phone: 'PHONE_NUMBER_ID_TI',
    waba: 'WABA_ID_TI',
  },
  pam: {
    token: 'WHATSAPP_TOKEN_PAM',
    phone: 'PHONE_NUMBER_ID_PAM',
    waba: 'WABA_ID_PAM',
  },
  patronato: {
    token: 'WHATSAPP_TOKEN_PATRONATO',
    phone: 'PHONE_NUMBER_ID_PATRONATO',
    waba: 'WABA_ID_PATRONATO',
  },
  educacion: {
    token: 'WHATSAPP_TOKEN_EDUCACION',
    phone: 'PHONE_NUMBER_ID_EDUCACION',
    waba: 'WABA_ID_EDUCACION',
  },
  educacion_ca: {
    token: 'WHATSAPP_TOKEN_EDUCACION_CA',
    phone: 'PHONE_NUMBER_ID_EDUCACION_CA',
    waba: 'WABA_ID_EDUCACION_CA',
  },
  educacion_ep: {
    token: 'WHATSAPP_TOKEN_EDUCACION_EP',
    phone: 'PHONE_NUMBER_ID_EDUCACION_EP',
    waba: 'WABA_ID_EDUCACION_EP',
  },
};

type MetaCache = {
  global: Record<string, string>;
} & Record<BusinessArea, Record<string, string>>;

function emptyCache(): MetaCache {
  const base = { global: {} } as MetaCache;
  for (const area of BUSINESS_AREAS) {
    base[area] = {};
  }
  return base;
}

let cache: MetaCache = emptyCache();
let lineCatalog: WhatsAppLineCatalogRow[] = [];
const warnedPhoneIdDupWithTi = new Set<string>();

export function normalizeSecretValue(value: unknown): string {
  let v = String(value ?? '')
    .replace(/^\uFEFF/, '')
    .trim();
  if (
    (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
    (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
  ) {
    v = v.slice(1, -1).trim();
  }
  return v;
}

export function setMetaSettingsCache(
  rows: { area: string; key: string; value: string }[],
): void {
  const next = emptyCache();
  for (const row of rows) {
    const area = String(row.area || '').trim();
    if (
      area === 'global' ||
      (BUSINESS_AREAS as readonly string[]).includes(area)
    ) {
      (next as Record<string, Record<string, string>>)[area][row.key] =
        row.value;
    }
  }
  cache = next;
  warnedPhoneIdDupWithTi.clear();
}

export function setWhatsAppLineCatalog(rows: WhatsAppLineCatalogRow[]): void {
  lineCatalog = rows.map((row) => ({ ...row }));
}

export function isWhatsAppLineCatalogEnabled(): boolean {
  return ['1', 'true', 'yes', 'on'].includes(
    String(process.env.WHATSAPP_LINE_CATALOG_ENABLED || '')
      .trim()
      .toLowerCase(),
  );
}

export function getVerifyToken(): string {
  return normalizeSecretValue(
    cache.global[META_SETTING_KEYS.verifyToken] ||
      process.env.VERIFY_TOKEN ||
      '',
  );
}

export function getAppSecret(): string {
  return normalizeSecretValue(
    cache.global[META_SETTING_KEYS.appSecret] || process.env.APP_SECRET || '',
  );
}

function buildLegacyWhatsAppCredentialsRaw(norm: BusinessArea): {
  token: string;
  phoneNumberId: string;
} {
  const row = cache[norm] || {};
  let token = normalizeSecretValue(row[META_SETTING_KEYS.whatsappToken] || '');
  let phoneNumberId = String(row[META_SETTING_KEYS.phoneNumberId] || '').trim();

  const fallbackToken = normalizeSecretValue(process.env.WHATSAPP_TOKEN || '');
  const fallbackPhone = String(process.env.PHONE_NUMBER_ID || '').trim();
  const envKeys = ENV_BY_AREA[norm];

  if (!token && envKeys) {
    token = normalizeSecretValue(process.env[envKeys.token] || fallbackToken);
  }
  if (!phoneNumberId && envKeys) {
    phoneNumberId = String(process.env[envKeys.phone] || fallbackPhone).trim();
  }

  return { token, phoneNumberId };
}

export function getWhatsAppCredentialsForArea(
  area: unknown,
): WhatsAppCredentials {
  const norm = normalizeArea(area);
  if (isWhatsAppLineCatalogEnabled()) {
    const line = getWhatsAppLineForArea(norm);
    if (line) return line;
    if (
      lineCatalog.some(
        (row) => row.legacyArea === norm || row.canonicalArea === norm,
      )
    ) {
      return { area: norm, token: '', phoneNumberId: '' };
    }
  }
  let { token, phoneNumberId } = buildLegacyWhatsAppCredentialsRaw(norm);

  if (norm !== 'ti') {
    const tiPid = String(
      buildLegacyWhatsAppCredentialsRaw('ti').phoneNumberId || '',
    ).trim();
    const pid = String(phoneNumberId || '').trim();
    if (tiPid && pid && pid === tiPid) {
      const fallbackPhone = String(process.env.PHONE_NUMBER_ID || '').trim();
      const envKeys = ENV_BY_AREA[norm];
      const preferred = String(
        (envKeys ? process.env[envKeys.phone] : '') || fallbackPhone,
      ).trim();
      if (preferred && preferred !== pid) {
        if (!warnedPhoneIdDupWithTi.has(norm)) {
          warnedPhoneIdDupWithTi.add(norm);
          console.warn(
            JSON.stringify({
              level: 'warn',
              message:
                'Credenciales Meta: Phone Number ID en app_settings coincide con TI; se usa PHONE_NUMBER_ID_* del entorno',
              area: norm,
            }),
          );
        }
        phoneNumberId = preferred;
      }
    }
  }

  return { token, phoneNumberId, area: norm };
}

export function getWabaIdOverrideForArea(area: unknown): string {
  const norm = normalizeArea(area);
  if (isWhatsAppLineCatalogEnabled()) {
    const line = getWhatsAppLineForArea(norm);
    if (line?.wabaId) return line.wabaId;
  }
  const row = cache[norm];
  const fromDb = String(row?.[META_SETTING_KEYS.wabaId] || '').trim();
  if (fromDb) return fromDb;
  const fallbackWaba = String(process.env.WABA_ID || '').trim();
  const envKeys = ENV_BY_AREA[norm];
  return envKeys ? String(process.env[envKeys.waba] || fallbackWaba).trim() : '';
}

/** Display phone (+51…) guardado en BD tras sync Graph; vacío si aún no se sincronizó. */
export function getStoredDisplayPhoneNumber(area: unknown): string {
  const norm = normalizeArea(area);
  if (isWhatsAppLineCatalogEnabled()) {
    const line = getWhatsAppLineForArea(norm);
    if (line?.displayPhoneNumber) return line.displayPhoneNumber;
  }
  return String(
    cache[norm]?.[META_SETTING_KEYS.displayPhoneNumber] || '',
  ).trim();
}

export function getStoredMetaRows(): MetaCache {
  return cache;
}

function resolveCatalogToken(row: WhatsAppLineCatalogRow): string {
  const source = String(row.credentialSource || '').trim();
  const ref = String(row.credentialRef || '').trim();
  if (source === 'env' && ref) {
    return normalizeSecretValue(process.env[ref] || '');
  }
  if (source === 'app_settings' && ref) {
    const separator = ref.indexOf(':');
    if (separator > 0) {
      const area = ref.slice(0, separator);
      const key = ref.slice(separator + 1);
      return normalizeSecretValue(
        (cache as Record<string, Record<string, string>>)[area]?.[key] || '',
      );
    }
  }
  if (source === 'encrypted_db' && row.encryptedToken) {
    try {
      return normalizeSecretValue(decryptMetaToken(row.encryptedToken));
    } catch (error) {
      console.error(
        JSON.stringify({
          level: 'error',
          message: 'No se pudo descifrar una credencial Meta del catálogo',
          credential_source: source,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  return '';
}

/**
 * Área de identidad/persistencia para la línea.
 * Educación siempre es canónica (`educacion`); CA/EP/General van en
 * programId/programKey. Los aliases educacion_ca/ep no se usan para captar.
 */
function effectiveCatalogArea(
  row: WhatsAppLineCatalogRow,
): BusinessArea | null {
  if (isValidBusinessArea(row.canonicalArea)) {
    return normalizeArea(row.canonicalArea);
  }
  if (row.legacyArea && isValidBusinessArea(row.legacyArea)) {
    const legacy = normalizeArea(row.legacyArea);
    // Alias histórico → canónica si el catálogo aún no trajo canonicalArea.
    if (legacy.startsWith('educacion_')) return normalizeArea('educacion');
    return legacy;
  }
  return null;
}

function resolveCatalogLine(
  row: WhatsAppLineCatalogRow,
): ResolvedWhatsAppLine | null {
  if (row.active === false) return null;
  const area = effectiveCatalogArea(row);
  const token = resolveCatalogToken(row);
  if (!area || !token || !row.phoneNumberId) return null;
  return {
    id: row.id,
    token,
    phoneNumberId: row.phoneNumberId,
    area,
    displayPhoneNumber: row.displayPhoneNumber,
    legacyArea: row.legacyArea,
    canonicalArea: row.canonicalArea,
    programId: row.programId,
    programKey: row.programKey,
    isDefault: row.isDefault,
    wabaId: row.wabaId,
  };
}

export function getWhatsAppLineForArea(
  area: BusinessArea,
): ResolvedWhatsAppLine | null {
  if (!isWhatsAppLineCatalogEnabled()) return null;
  const canonicalDefault = lineCatalog.find(
    (row) =>
      row.canonicalArea === area && row.isDefault && row.active !== false,
  );
  if (canonicalDefault) return resolveCatalogLine(canonicalDefault);
  if (lineCatalog.some((row) => row.canonicalArea === area)) return null;
  // Legacy program aliases retain their original sender during transition.
  const exactLegacy = lineCatalog.find(
    (row) => row.legacyArea === area && row.active !== false,
  );
  return exactLegacy ? resolveCatalogLine(exactLegacy) : null;
}

export function isKnownWhatsAppPhoneNumberId(phoneNumberId: string): boolean {
  return (
    isWhatsAppLineCatalogEnabled() &&
    lineCatalog.some((line) => line.phoneNumberId === phoneNumberId)
  );
}

export function getWhatsAppLineByPhoneNumberId(
  phoneNumberId: unknown,
): ResolvedWhatsAppLine | null {
  if (!isWhatsAppLineCatalogEnabled()) return null;
  const id = String(phoneNumberId || '').trim();
  if (!id) return null;
  const row = lineCatalog.find((line) => line.phoneNumberId === id);
  return row ? resolveCatalogLine(row) : null;
}

/**
 * Línea de un mensaje entrante, aunque esté inactiva o sin token: el chat se
 * guarda en ella y nunca en el de otra. Para enviar usar getWhatsAppLineByPhoneNumberId.
 */
export function getInboundLineByPhoneNumberId(
  phoneNumberId: unknown,
): (WhatsAppLineCatalogRow & { area: BusinessArea }) | null {
  if (!isWhatsAppLineCatalogEnabled()) return null;
  const id = String(phoneNumberId || '').trim();
  const row = id ? lineCatalog.find((line) => line.phoneNumberId === id) : undefined;
  const area = row ? effectiveCatalogArea(row) : null;
  return row && area ? { ...row, area } : null;
}

export function resolveWhatsAppAreaFromCatalogWaba(
  wabaId: unknown,
): BusinessArea | null {
  if (!isWhatsAppLineCatalogEnabled()) return null;
  const id = String(wabaId || '').trim();
  if (!id) return null;
  const areas = new Set(
    lineCatalog
      .filter((line) => line.wabaId === id && line.active !== false)
      .map(effectiveCatalogArea)
      .filter((area): area is BusinessArea => Boolean(area)),
  );
  return areas.size === 1 ? Array.from(areas)[0] : null;
}

export function getConfiguredWhatsAppCatalogLines(): ResolvedWhatsAppLine[] {
  if (!isWhatsAppLineCatalogEnabled()) return [];
  return lineCatalog
    .map(resolveCatalogLine)
    .filter((line): line is ResolvedWhatsAppLine => Boolean(line));
}
