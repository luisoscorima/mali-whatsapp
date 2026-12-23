import { AsyncLocalStorage } from 'node:async_hooks';
import type { AuthUser } from '../auth/auth.types';

export type SegmentAccessRef = {
  id: number;
  slug: string;
  programId: number | null;
};

export type BusinessAccessScope = {
  businessAreaId: number;
  canonicalArea: string;
  mode: 'all' | 'restricted';
  /**
   * Recorte de líneas, independiente de `mode`: excluir una línea a quien tiene
   * el área completa limita su bandeja sin recortarle los contactos.
   */
  lineMode: 'all' | 'restricted';
  programIds: number[];
  lineIds: number[];
  /** Asesor de Educación que cambió de equipo: líneas de lo que dejó. Solo abre ahí sus ciclos abiertos. */
  exitLineIds?: number[];
  exitCategorySlugs?: string[];
  /** Chats de sus ciclos abiertos o ventas fuera de sus líneas (`keptChats`): abre esos, no la línea. */
  keptConversationIds?: number[];
  keptLineIds?: number[];
  keptCategorySlugs?: string[];
  /** null: ve todas las categorías. En Educación restringida, las que tiene marcadas. */
  categorySlugs: string[] | null;
  /**
   * ACL de segmentos. null = sin recorte por include.
   * Si hay refs, el contacto debe tener al menos uno.
   */
  segmentInclude: SegmentAccessRef[] | null;
  /** Contactos con cualquiera de estos segmentos quedan ocultos. */
  segmentExclude: SegmentAccessRef[];
  /** Asesor de Educación: solo sus chats y clientes asignados. */
  ownUserId?: number;
};

export const businessAccessContext = new AsyncLocalStorage<
  BusinessAccessScope | undefined
>();

export function currentBusinessAccess(): BusinessAccessScope | undefined {
  return businessAccessContext.getStore();
}

/** Recorte del universo de contactos (categorías/programas del usuario). */
export function restrictedAccess(): BusinessAccessScope | undefined {
  const scope = businessAccessContext.getStore();
  return scope?.mode === 'restricted' ? scope : undefined;
}

/** Recorte de líneas para bandeja y conversaciones, aunque `mode` sea 'all'. */
export function lineAccess(): BusinessAccessScope | undefined {
  const scope = businessAccessContext.getStore();
  return scope?.lineMode === 'restricted' ? scope : undefined;
}

/** Líneas donde puede tener chats propios, con las del equipo que dejó y las de otros chats de sus clientes. */
export function chatLineIds(access: BusinessAccessScope): number[] {
  return [...access.lineIds, ...(access.exitLineIds ?? []), ...(access.keptLineIds ?? [])];
}

export function runWithBusinessAccess<T>(user: AuthUser, fn: () => T): T {
  return businessAccessContext.run(
    user.isMaster ? undefined : user.businessAccess,
    fn,
  );
}
