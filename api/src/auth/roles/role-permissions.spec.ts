import { PERMISSION } from './permission-codes';
import { ROLE_PERMISSIONS } from './role-permissions';
import { assertPermissionCatalogComplete } from './roles-catalog.util';

describe('role permissions', () => {
  it('lets commercial advisors use templates in Chats without exposing the Templates module', () => {
    expect(ROLE_PERMISSIONS.asesor_comercial).toContain(
      PERMISSION.TEMPLATES_SEND_FROM_CHAT,
    );
    expect(ROLE_PERMISSIONS.asesor_comercial).not.toContain(
      PERMISSION.TEMPLATES_LIST,
    );
  });

  it('only coordinators (and master) assign chats, because that changes the cycle advisor', () => {
    expect(ROLE_PERMISSIONS.coordinador).toContain(PERMISSION.CONVERSATIONS_ASSIGN);
    expect(ROLE_PERMISSIONS.master).toContain(PERMISSION.CONVERSATIONS_ASSIGN);
    for (const role of ['supervisor', 'asesor_comercial', 'gestor', 'analista'] as const) {
      expect(ROLE_PERMISSIONS[role]).not.toContain(PERMISSION.CONVERSATIONS_ASSIGN);
    }
  });

  it('gives coordinators template Meta sync, duplicate, and contact create/update', () => {
    expect(ROLE_PERMISSIONS.coordinador).toEqual(
      expect.arrayContaining([
        PERMISSION.TEMPLATES_SYNC,
        PERMISSION.TEMPLATES_DUPLICATE,
        PERMISSION.CONTACTS_CREATE,
        PERMISSION.CONTACTS_UPDATE,
      ]),
    );
  });

  it('keeps every permission represented in the admin roles catalog', () => {
    expect(() => assertPermissionCatalogComplete()).not.toThrow();
  });
});
