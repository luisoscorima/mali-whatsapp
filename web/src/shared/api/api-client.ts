import { clearToken, getToken, setToken } from './token';
import type {
  ApiResponse,
  AreaLineInfo,
  AuthUser,
  HealthResult,
  LoginResult,
} from './types';

type RequestMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

type RequestOptions = {
  method?: RequestMethod;
  body?: unknown;
  skipAuth?: boolean;
  /** 401 esperado (p. ej. comprobar sesión en login); no dispara logout global */
  sessionProbe?: boolean;
  signal?: AbortSignal;
};

let unauthorizedHandler: (() => void) | null = null;

export function onUnauthorized(handler: () => void): void {
  unauthorizedHandler = handler;
}

function notifyUnauthorized(): void {
  clearToken();
  unauthorizedHandler?.();
}

function parseErrorBody(
  body: unknown,
  fallback: string,
): { error: string; code?: string; missing_fields?: string[] } {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    const code = typeof record.code === 'string' ? record.code : undefined;
    const missing_fields = Array.isArray(record.missing_fields)
      ? record.missing_fields.map(String)
      : undefined;
    // NestJS pone el detalle útil en `message`; `error` suele ser solo "Bad Request".
    if (typeof record.message === 'string' && record.message.trim()) {
      return { error: record.message, code, missing_fields };
    }
    if (Array.isArray(record.message)) {
      return {
        error: record.message.map(String).join(', '),
        code,
        missing_fields,
      };
    }
    if (
      typeof record.error === 'string' &&
      record.error.trim() &&
      record.error !== 'Bad Request'
    ) {
      return { error: record.error, code, missing_fields };
    }
    if (code || missing_fields?.length) {
      return { error: fallback, code, missing_fields };
    }
  }
  return { error: fallback };
}

/**
 * Al publicar, el servidor deja de responder unos segundos: las lecturas se reintentan solas durante 30. Lo que guarda no
 * se reintenta, para no repetirlo.
 */
async function fetchRetrying(url: string, init: RequestInit): Promise<Response> {
  const waits = init.method === 'GET' ? [2, 4, 8, 8, 8] : [];
  for (;;) {
    const wait = waits.shift();
    try {
      const res = await fetch(url, init);
      // Con JSON respondió la API: es un error suyo, no un reinicio.
      if (!wait || ![502, 503].includes(res.status) || res.headers.get('content-type')?.includes('json')) return res;
    } catch (error) {
      if (!wait || init.signal?.aborted) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  }
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiResponse<T>> {
  const headers: HeadersInit = {
    Accept: 'application/json',
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const token = getToken();
  if (!options.skipAuth && token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetchRetrying(path, {
    method: options.method ?? 'GET',
    headers,
    credentials: 'include',
    signal: options.signal,
    body:
      options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  let body: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (res.status === 401 && !options.skipAuth && !options.sessionProbe) {
    notifyUnauthorized();
    return { ok: false, error: 'No autenticado' };
  }

  if (res.status === 401 && options.sessionProbe) {
    return { ok: false, error: 'No autenticado' };
  }

  if (body && typeof body === 'object' && 'ok' in body) {
    const envelope = body as ApiResponse<T> & {
      code?: string;
      missing_fields?: string[];
    };
    if (!envelope.ok) {
      return {
        ok: false,
        error: envelope.error || 'Error de solicitud',
        ...(typeof envelope.code === 'string' ? { code: envelope.code } : {}),
        ...(Array.isArray(envelope.missing_fields)
          ? { missing_fields: envelope.missing_fields.map(String) }
          : {}),
      };
    }
    return envelope;
  }

  if (!res.ok) {
    const parsed = parseErrorBody(body, res.status === 502
      ? 'MALI ONE WhatsApp se está actualizando. Espera un momento y vuelve a intentarlo.' : `Error ${res.status}`);
    return {
      ok: false,
      error: parsed.error,
      ...(parsed.code ? { code: parsed.code } : {}),
      ...(parsed.missing_fields ? { missing_fields: parsed.missing_fields } : {}),
    };
  }

  return { ok: true, data: body as T };
}

export const apiClient = {
  async get<T>(path: string, options?: { signal?: AbortSignal }): Promise<ApiResponse<T>> {
    return request<T>(path, options);
  },

  async post<T>(path: string, body: unknown): Promise<ApiResponse<T>> {
    return request<T>(path, { method: 'POST', body });
  },

  async patch<T>(path: string, body: unknown): Promise<ApiResponse<T>> {
    return request<T>(path, { method: 'PATCH', body });
  },

  async postFormData<T>(path: string, formData: FormData): Promise<ApiResponse<T>> {
    const headers: HeadersInit = { Accept: 'application/json' };
    const token = getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(path, { method: 'POST', headers, credentials: 'include', body: formData });
    let body: unknown = null;
    const text = await res.text();
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }

    if (res.status === 401) {
      notifyUnauthorized();
      return { ok: false, error: 'No autenticado' };
    }

    if (body && typeof body === 'object' && 'ok' in body) {
      const envelope = body as ApiResponse<T>;
      if (!envelope.ok) {
        return { ok: false, error: envelope.error || 'Error de solicitud' };
      }
      return envelope;
    }

    if (res.status === 413) {
      return {
        ok: false,
        error:
          'Archivo demasiado grande (PDF hasta 25 MB). Si persiste, revisa el límite en Nginx Proxy Manager.',
      };
    }

    if (!res.ok) {
      const parsed = parseErrorBody(body, `Error ${res.status}`);
      return {
        ok: false,
        error: parsed.error,
        ...(parsed.code ? { code: parsed.code } : {}),
        ...(parsed.missing_fields
          ? { missing_fields: parsed.missing_fields }
          : {}),
      };
    }

    return { ok: true, data: body as T };
  },

  async delete<T>(path: string): Promise<ApiResponse<T>> {
    return request<T>(path, { method: 'DELETE' });
  },

  async download(path: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const headers: HeadersInit = {};
    const token = getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(path, { headers, credentials: 'include' });
    if (res.status === 401) {
      notifyUnauthorized();
      return { ok: false, error: 'No autenticado' };
    }
    if (!res.ok) {
      const text = await res.text();
      return { ok: false, error: text || `Error ${res.status}` };
    }

    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match?.[1] || 'descarga';

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
    return { ok: true };
  },

  getSession(): Promise<
    ApiResponse<{ authenticated: boolean; user?: AuthUser }>
  > {
    return request<{ authenticated: boolean; user?: AuthUser }>(
      '/api/auth/session',
      { skipAuth: true },
    );
  },

  getMe(options?: { sessionProbe?: boolean }): Promise<ApiResponse<AuthUser>> {
    return request<AuthUser>('/api/me', options);
  },

  getAuthConfig(): Promise<ApiResponse<{ googleEnabled: boolean }>> {
    return request<{ googleEnabled: boolean }>('/api/auth/config', {
      skipAuth: true,
    });
  },

  async login(
    email: string,
    password: string,
  ): Promise<ApiResponse<LoginResult>> {
    const result = await request<LoginResult>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuth: true,
    });
    if (result.ok) {
      setToken(result.data.accessToken);
    }
    return result;
  },

  async changePassword(body: {
    current_password: string;
    new_password: string;
    confirm_password: string;
  }): Promise<ApiResponse<LoginResult>> {
    const result = await request<LoginResult>('/api/auth/change-password', {
      method: 'POST',
      body,
    });
    if (result.ok) {
      setToken(result.data.accessToken);
    }
    return result;
  },

  async logout(): Promise<void> {
    try {
      // Enviar Bearer/cookie para cerrar login_logs; sessionProbe evita loop en 401.
      await request<{ ok: true }>('/api/auth/logout', {
        method: 'POST',
        sessionProbe: true,
      });
    } catch {
      /* red de fondo: igual limpiamos cliente */
    }
    clearToken();
    unauthorizedHandler?.();
  },

  switchArea(area: string): Promise<ApiResponse<{ user: AuthUser }>> {
    return request<{ user: AuthUser }>('/api/account/switch-area', {
      method: 'POST',
      body: { area },
    });
  },

  getAreaLines(): Promise<ApiResponse<AreaLineInfo[]>> {
    return request<AreaLineInfo[]>('/api/account/area-lines');
  },

  getEducationCategories(): Promise<ApiResponse<Array<{ slug: string; label: string }>>> {
    return request<Array<{ slug: string; label: string }>>('/api/me/categories');
  },

  async getHealth(): Promise<HealthResult> {
    const res = await fetch('/health');
    const body = (await res.json()) as HealthResult;
    return body;
  },
};

export type { ApiResponse, AuthUser, AreaLineInfo, LoginResult, HealthResult };
