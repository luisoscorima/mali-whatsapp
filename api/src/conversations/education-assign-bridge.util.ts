import type { AuthUser } from '../auth/auth.types';
import type { RoleSlug } from '../auth/roles/role-permissions';

type AssignUser = Pick<
  AuthUser,
  'id' | 'isBootstrapAdmin' | 'isMaster' | 'canAssignConversations'
> & { roleSlug: RoleSlug | string | null };

/** Coordinador/master: lista completa y reasignación. */
export function isEducationAssignCoordinator(user: AssignUser): boolean {
  return user.isBootstrapAdmin || user.isMaster || user.canAssignConversations;
}

/**
 * En Educación: coordinador/master o asesor (claim).
 * Fuera de Educación el caller usa solo canAssignConversations.
 */
export function canAssignEducationConversations(user: AssignUser): boolean {
  if (user.isBootstrapAdmin || user.isMaster) return true;
  return user.canAssignConversations || user.roleSlug === 'asesor_comercial';
}

/** Claim: solo yo y solo si el ciclo WA aún no tiene titular. */
export function educationClaimBlocked(input: {
  user: AssignUser;
  assigneeUserId: number;
  cycleAssignedUserId: number | null;
}): string | null {
  if (isEducationAssignCoordinator(input.user)) return null;
  if (input.assigneeUserId !== input.user.id) {
    return 'Solo puedes asignarte a ti mismo';
  }
  if (input.cycleAssignedUserId) {
    return 'El ciclo ya tiene asesor';
  }
  return null;
}
