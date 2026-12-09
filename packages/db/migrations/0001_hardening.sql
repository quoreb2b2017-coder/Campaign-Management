-- History tables are append-only: no UPDATE or DELETE, whatever role connects.
CREATE OR REPLACE FUNCTION lm_block_history_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
--> statement-breakpoint
CREATE TRIGGER lead_events_append_only BEFORE UPDATE OR DELETE ON lead_events FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
--> statement-breakpoint
CREATE TRIGGER lead_versions_append_only BEFORE UPDATE OR DELETE ON lead_versions FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
--> statement-breakpoint
-- A delivery format version cannot change once a batch has used it.
CREATE OR REPLACE FUNCTION lm_block_frozen_schema() RETURNS trigger AS $$
BEGIN
  IF OLD.frozen_at IS NOT NULL AND (NEW.file_format IS DISTINCT FROM OLD.file_format OR NEW.file_name_pattern IS DISTINCT FROM OLD.file_name_pattern) THEN
    RAISE EXCEPTION 'Delivery format version % is frozen', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER delivery_schema_versions_frozen BEFORE UPDATE ON delivery_schema_versions FOR EACH ROW EXECUTE FUNCTION lm_block_frozen_schema();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION lm_block_frozen_mappings() RETURNS trigger AS $$
DECLARE frozen timestamptz;
BEGIN
  SELECT frozen_at INTO frozen FROM delivery_schema_versions WHERE id = COALESCE(OLD.schema_version_id, NEW.schema_version_id);
  IF frozen IS NOT NULL THEN
    RAISE EXCEPTION 'Mappings of a frozen delivery format cannot change';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER field_mappings_frozen BEFORE INSERT OR UPDATE OR DELETE ON field_mappings FOR EACH ROW EXECUTE FUNCTION lm_block_frozen_mappings();
--> statement-breakpoint
-- A closed lead must say why.
ALTER TABLE leads ADD CONSTRAINT leads_close_reason_ck CHECK (stage <> 'closed' OR close_reason IS NOT NULL);
--> statement-breakpoint
ALTER TABLE allocations ADD CONSTRAINT allocations_target_ck CHECK (num_nonnulls(user_id, team_id) = 1 AND quantity >= 0);
--> statement-breakpoint
ALTER TABLE allocation_exceptions ADD CONSTRAINT allocation_exceptions_four_eyes_ck CHECK (decided_by IS NULL OR decided_by <> requested_by);
