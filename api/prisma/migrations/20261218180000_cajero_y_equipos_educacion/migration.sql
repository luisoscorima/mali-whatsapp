-- Rol Cajero (trabaja en MALI ONE, sin permisos aquí) y equipos de Cursos de Arte y Extensión Profesional.
ALTER TABLE user_area_memberships DROP CONSTRAINT user_area_memberships_role_slug_check;
ALTER TABLE user_area_memberships ADD CONSTRAINT user_area_memberships_role_slug_check
  CHECK (role_slug IN ('asesor_comercial', 'analista', 'gestor', 'supervisor', 'coordinador', 'cajero', 'master'));

-- Entran con Google: la clave guardada no es un hash válido y no sirve para ingresar.
INSERT INTO users (email, password_hash, area, role_slug, is_provisioned)
SELECT email, 'google-only', 'educacion', 'cajero', TRUE
FROM (VALUES ('maltuna@mali.pe'), ('cajero1@mali.pe'), ('cajero2@mali.pe'), ('cajero3@mali.pe')) AS c(email)
ON CONFLICT (email) DO UPDATE SET
  area = 'educacion', role_slug = 'cajero', is_provisioned = TRUE,
  can_edit_ai_prompt = FALSE, can_view_audit_logs = FALSE, can_view_integration = FALSE,
  can_edit_business_hours = FALSE, can_view_reports = FALSE, can_assign_conversations = FALSE,
  can_manage_attributes = FALSE, can_manage_segments = FALSE, can_view_conversation_stats = FALSE,
  can_view_campaign_stats = FALSE, can_manage_leads = FALSE
WHERE NOT users.is_master;

INSERT INTO user_area_memberships (user_id, business_area_id, role_slug, access_mode, include_general)
SELECT u.id, b.id, 'cajero', 'all', TRUE
FROM users u JOIN business_areas b ON b.slug = 'educacion'
WHERE u.email IN ('maltuna@mali.pe', 'cajero1@mali.pe', 'cajero2@mali.pe', 'cajero3@mali.pe') AND NOT u.is_master
ON CONFLICT (user_id, business_area_id) DO UPDATE SET
  role_slug = 'cajero', access_mode = 'all', include_general = TRUE, active = TRUE, updated_at = NOW();

INSERT INTO user_program_grants (membership_id, program_id)
SELECT m.id, p.id
FROM user_area_memberships m
JOIN users u ON u.id = m.user_id
JOIN business_areas b ON b.id = m.business_area_id AND b.slug = 'educacion'
JOIN business_programs p ON p.business_area_id = b.id AND p.active
WHERE u.email IN ('maltuna@mali.pe', 'cajero1@mali.pe', 'cajero2@mali.pe', 'cajero3@mali.pe') AND NOT u.is_master
ON CONFLICT DO NOTHING;

-- Equipos: se suma la categoría; general y zonas se conservan.
INSERT INTO user_program_grants (membership_id, program_id)
SELECT m.id, p.id
FROM (VALUES
  ('darias@mali.pe', 'ep'), ('mprado@mali.pe', 'ep'), ('kbaumann@mali.pe', 'ep'),
  ('khuerta@mali.pe', 'ca'), ('kvillegas@mali.pe', 'ca'), ('gbacaflor@mali.pe', 'ca'), ('bsegura@mali.pe', 'ca'),
  ('asesordeadmision1@mali.pe', 'ca'), ('asesordeadmision2@mali.pe', 'ca'), ('asesordeadmision3@mali.pe', 'ca')
) AS t(email, team)
JOIN users u ON u.email = t.email
JOIN user_area_memberships m ON m.user_id = u.id AND m.access_mode = 'restricted'
JOIN business_areas b ON b.id = m.business_area_id AND b.slug = 'educacion'
JOIN business_programs p ON p.business_area_id = b.id AND p.slug = t.team
ON CONFLICT DO NOTHING;
