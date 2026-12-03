-- Line exclusions + segment include/exclude overlays on area memberships.

CREATE TABLE user_line_exclusions (
  membership_id INTEGER NOT NULL REFERENCES user_area_memberships(id) ON DELETE CASCADE,
  line_id INTEGER NOT NULL REFERENCES whatsapp_lines(id) ON DELETE CASCADE,
  PRIMARY KEY (membership_id, line_id)
);

CREATE TABLE user_segment_grants (
  membership_id INTEGER NOT NULL REFERENCES user_area_memberships(id) ON DELETE CASCADE,
  segment_id INTEGER NOT NULL REFERENCES segment_definitions(id) ON DELETE CASCADE,
  PRIMARY KEY (membership_id, segment_id)
);

CREATE TABLE user_segment_exclusions (
  membership_id INTEGER NOT NULL REFERENCES user_area_memberships(id) ON DELETE CASCADE,
  segment_id INTEGER NOT NULL REFERENCES segment_definitions(id) ON DELETE CASCADE,
  PRIMARY KEY (membership_id, segment_id)
);

CREATE OR REPLACE FUNCTION enforce_same_business_area() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_area INTEGER; target_area INTEGER;
BEGIN
 IF TG_TABLE_NAME='contact_programs' THEN
   SELECT business_area_id INTO owner_area FROM contacts WHERE id=NEW.contact_id;
   SELECT business_area_id INTO target_area FROM business_programs WHERE id=NEW.program_id;
 ELSIF TG_TABLE_NAME='user_program_grants' THEN
   SELECT business_area_id INTO owner_area FROM user_area_memberships WHERE id=NEW.membership_id;
   SELECT business_area_id INTO target_area FROM business_programs WHERE id=NEW.program_id;
 ELSIF TG_TABLE_NAME IN ('user_line_grants', 'user_line_exclusions') THEN
   SELECT business_area_id INTO owner_area FROM user_area_memberships WHERE id=NEW.membership_id;
   SELECT business_area_id INTO target_area FROM whatsapp_lines WHERE id=NEW.line_id;
 ELSIF TG_TABLE_NAME IN ('user_segment_grants', 'user_segment_exclusions') THEN
   SELECT business_area_id INTO owner_area FROM user_area_memberships WHERE id=NEW.membership_id;
   SELECT business_area_id INTO target_area FROM segment_definitions WHERE id=NEW.segment_id;
 ELSIF TG_TABLE_NAME='whatsapp_lines' THEN
   IF NEW.program_id IS NULL THEN RETURN NEW; END IF;
   owner_area := NEW.business_area_id;
   SELECT business_area_id INTO target_area FROM business_programs WHERE id=NEW.program_id;
 END IF;
 IF owner_area IS NULL OR target_area IS NULL OR owner_area <> target_area THEN
   RAISE EXCEPTION 'Cross-area relationship is not allowed in %',TG_TABLE_NAME USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER line_exclusion_area BEFORE INSERT OR UPDATE ON user_line_exclusions
  FOR EACH ROW EXECUTE FUNCTION enforce_same_business_area();
CREATE TRIGGER segment_grant_area BEFORE INSERT OR UPDATE ON user_segment_grants
  FOR EACH ROW EXECUTE FUNCTION enforce_same_business_area();
CREATE TRIGGER segment_exclusion_area BEFORE INSERT OR UPDATE ON user_segment_exclusions
  FOR EACH ROW EXECUTE FUNCTION enforce_same_business_area();
