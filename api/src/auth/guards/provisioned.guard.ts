import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { AuthUser } from '../auth.types';

@Injectable()
export class ProvisionedGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ user?: AuthUser }>();
    const user = request.user;
    if (!user) {
      return true;
    }
    // Sin permisos no basta: hay rutas que solo piden cuenta con acceso.
    if (user.roleSlug === 'cajero') {
      throw new ForbiddenException(
        'El rol Cajero trabaja en MALI ONE > CRM Educación, no en MALI WhatsApp.',
      );
    }
    if (user.isMaster || user.isProvisioned) {
      return true;
    }
    throw new ForbiddenException(
      'Tu cuenta aún no tiene acceso asignado. Contacta al administrador.',
    );
  }
}
