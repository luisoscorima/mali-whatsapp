# Roles — changelog

Vigente: [ROLES.md](./ROLES.md).

## 2026-12-19 — A MALI ONE solo va la gente de Educación

- `GET /api/crm/education/users` (lista con la que MALI ONE da entrada al CRM Educación) manda solo a quien tiene membresía activa en Educación, más los master. Antes mandaba a todos con su rol general: los coordinadores de PAM y Patronato entraban a ONE como coordinadores de Educación.

## 2026-12-18 — Cambio de equipo del asesor

- Quitar CA o EP a un asesor lo deja «en salida» de esa categoría (tabla `user_category_exits`, migración `20261218210000_user_category_exits`, que registra a kbaumann en salida de CA): termina sus ciclos abiertos ahí y no recibe nada nuevo.
- El editor de usuarios avisa al quitar CA o EP a un asesor.
- `education/users` (directorio para ONE) envía `exit_categories`.

## 2026-12-18 — Cajero, equipos y sincronización con MALI ONE

- Rol `cajero` sin permisos: la API responde 403 y la web muestra un aviso con «Cerrar sesión». Sembrados `maltuna`, `cajero1`, `cajero2` y `cajero3` (@mali.pe).
- Equipos CA y EP de los diez asesores de admisión (migraciones `20261218180000` y `20261218190000`).
- El asesor de Educación ve solo lo asignado a él; los chats sin asesor los ve coordinación.

## 2026-12-16 — Coordinador: sync Meta, duplicar plantilla y contactos create/update

- `coordinador` gana `templates.sync`, `templates.duplicate`, `contacts.create` y `contacts.update` (antes solo gestor/master o asesor).

## 2026-10 — Roles v1

- Mapa `ROLE_PERMISSIONS` en código; seed de usuarios operativos Educación/PAM/Patronato.
- Documento unificado como `ROLES.md` (antes `ROLES-PERMISOS.md`).
