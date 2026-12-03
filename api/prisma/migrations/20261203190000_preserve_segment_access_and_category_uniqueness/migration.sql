BEGIN;

-- The initial migration created standalone indexes. The category migration
-- already supplies partial unique indexes for General and for each program.
DROP INDEX IF EXISTS "segment_definitions_area_slug_key";
DROP INDEX IF EXISTS "contact_segments_contact_id_segment_slug_key";

-- Removing an assigned segment must not silently widen a user's access.
ALTER TABLE "user_segment_grants"
  DROP CONSTRAINT "user_segment_grants_segment_id_fkey",
  ADD CONSTRAINT "user_segment_grants_segment_id_fkey"
    FOREIGN KEY ("segment_id") REFERENCES "segment_definitions"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "user_segment_exclusions"
  DROP CONSTRAINT "user_segment_exclusions_segment_id_fkey",
  ADD CONSTRAINT "user_segment_exclusions_segment_id_fkey"
    FOREIGN KEY ("segment_id") REFERENCES "segment_definitions"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION;

COMMIT;
