-- Completa el alta aunque el entorno no tuviera las cuentas o sus membresías.
-- Preserva contraseñas, zonas, líneas y la opción General de cuentas existentes.
DO $$
DECLARE
  asesor RECORD;
  area_id INTEGER;
  usuario_id INTEGER;
  membresia_id INTEGER;
BEGIN
  SELECT id INTO STRICT area_id FROM business_areas WHERE slug = 'educacion';
  FOR asesor IN SELECT * FROM (VALUES
    ('darias@mali.pe', 'ep'), ('mprado@mali.pe', 'ep'), ('kbaumann@mali.pe', 'ep'),
    ('khuerta@mali.pe', 'ca'), ('kvillegas@mali.pe', 'ca'), ('gbacaflor@mali.pe', 'ca'), ('bsegura@mali.pe', 'ca'),
    ('asesordeadmision1@mali.pe', 'ca'), ('asesordeadmision2@mali.pe', 'ca'), ('asesordeadmision3@mali.pe', 'ca')
  ) AS equipos(email, equipo)
  LOOP
    INSERT INTO users (email, password_hash, area, role_slug, is_provisioned)
    VALUES (asesor.email, 'google-only', 'educacion', 'asesor_comercial', TRUE)
    ON CONFLICT (email) DO UPDATE SET
      area = 'educacion', role_slug = 'asesor_comercial', is_provisioned = TRUE,
      can_edit_ai_prompt = FALSE, can_view_audit_logs = FALSE, can_view_integration = FALSE,
      can_edit_business_hours = FALSE, can_view_reports = FALSE, can_assign_conversations = FALSE,
      can_manage_attributes = FALSE, can_manage_segments = FALSE, can_view_conversation_stats = FALSE,
      can_view_campaign_stats = FALSE, can_manage_leads = FALSE
    WHERE NOT users.is_master
    RETURNING id INTO usuario_id;
    CONTINUE WHEN usuario_id IS NULL;

    INSERT INTO user_area_memberships (user_id, business_area_id, role_slug, access_mode, include_general)
    VALUES (usuario_id, area_id, 'asesor_comercial', 'restricted', FALSE)
    ON CONFLICT (user_id, business_area_id) DO UPDATE SET
      role_slug = 'asesor_comercial', access_mode = 'restricted', active = TRUE, updated_at = NOW()
    RETURNING id INTO membresia_id;

    INSERT INTO user_program_grants (membership_id, program_id)
    SELECT membresia_id, id FROM business_programs WHERE business_area_id = area_id AND slug = asesor.equipo
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;
