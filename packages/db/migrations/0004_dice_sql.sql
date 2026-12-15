-- DICE: extensions, specialised indexes, integrity guards. Additive only.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
-- Fuzzy candidate generation (trigram) and phone matching.
CREATE INDEX IF NOT EXISTS data_records_company_trgm_idx ON data_records USING gin (company_key gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS data_records_last_trgm_idx ON data_records USING gin (last_key gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS data_records_phone_keys_idx ON data_records USING gin (phone_keys);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS contacts_last_trgm_idx ON contacts USING gin (lower(last_name) gin_trgm_ops);
--> statement-breakpoint
-- One active DNC entry per value and scope (NULL-safe scope columns).
CREATE UNIQUE INDEX IF NOT EXISTS dnc_active_uq ON dnc_entries (tenant_id, kind, match_key, scope, coalesce(client_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE status = 'active';
--> statement-breakpoint
ALTER TABLE dnc_entries ADD CONSTRAINT dnc_entries_kind_ck CHECK (kind IN ('phone', 'email')) NOT VALID;
--> statement-breakpoint
ALTER TABLE dnc_entries ADD CONSTRAINT dnc_entries_scope_ck CHECK (
  (scope = 'global' AND client_id IS NULL AND campaign_id IS NULL)
  OR (scope = 'client' AND client_id IS NOT NULL)
  OR (scope = 'campaign' AND campaign_id IS NOT NULL)) NOT VALID;
--> statement-breakpoint
ALTER TABLE dnc_entries ADD CONSTRAINT dnc_entries_status_ck CHECK (status IN ('active', 'inactive')) NOT VALID;
--> statement-breakpoint
ALTER TABLE dnc_entries VALIDATE CONSTRAINT dnc_entries_kind_ck;
--> statement-breakpoint
ALTER TABLE dnc_entries VALIDATE CONSTRAINT dnc_entries_scope_ck;
--> statement-breakpoint
ALTER TABLE dnc_entries VALIDATE CONSTRAINT dnc_entries_status_ck;
--> statement-breakpoint
ALTER TABLE suppressions ADD CONSTRAINT suppressions_status_ck CHECK (status IN ('active', 'inactive')) NOT VALID;
--> statement-breakpoint
ALTER TABLE suppressions VALIDATE CONSTRAINT suppressions_status_ck;
--> statement-breakpoint
ALTER TABLE data_records ADD CONSTRAINT data_records_state_ck CHECK (state IN ('IMPORTED','PROFILED','CLEANSING','VALIDATING','ENRICHMENT_PENDING','ENRICHING','SCREENING','NEEDS_QC','APPROVED','REJECTED','BLOCKED','EXPORT_READY','EXPORTED','FAILED','MERGED','PROMOTED')) NOT VALID;
--> statement-breakpoint
ALTER TABLE data_records VALIDATE CONSTRAINT data_records_state_ck;
--> statement-breakpoint
ALTER TABLE data_records ADD CONSTRAINT data_records_screening_ck CHECK (screening_status IN ('clear','suppressed','dnc','blocked','error','unscreened')) NOT VALID;
--> statement-breakpoint
ALTER TABLE data_records VALIDATE CONSTRAINT data_records_screening_ck;
--> statement-breakpoint
-- History tables are append-only (same guard as audit_logs, lead_events, lead_versions).
CREATE TRIGGER data_field_provenance_append_only BEFORE UPDATE OR DELETE ON data_field_provenance FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
--> statement-breakpoint
CREATE TRIGGER data_job_events_append_only BEFORE UPDATE OR DELETE ON data_job_events FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
--> statement-breakpoint
CREATE TRIGGER data_screenings_append_only BEFORE UPDATE OR DELETE ON data_screenings FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
--> statement-breakpoint
CREATE TRIGGER data_qc_reviews_append_only BEFORE UPDATE OR DELETE ON data_qc_reviews FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
--> statement-breakpoint
CREATE TRIGGER data_rule_versions_append_only BEFORE UPDATE OR DELETE ON data_rule_versions FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
--> statement-breakpoint
-- Vault entries are deactivated, never deleted.
CREATE OR REPLACE FUNCTION lm_block_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Rows in % cannot be deleted; deactivate them instead', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER suppressions_no_delete BEFORE DELETE ON suppressions FOR EACH ROW EXECUTE FUNCTION lm_block_delete();
--> statement-breakpoint
CREATE TRIGGER dnc_entries_no_delete BEFORE DELETE ON dnc_entries FOR EACH ROW EXECUTE FUNCTION lm_block_delete();
--> statement-breakpoint
-- Raw imported values can never be changed after import.
CREATE OR REPLACE FUNCTION lm_protect_raw_record() RETURNS trigger AS $$
BEGIN
  IF NEW.raw IS DISTINCT FROM OLD.raw OR NEW.source IS DISTINCT FROM OLD.source OR NEW.row_no IS DISTINCT FROM OLD.row_no
     OR NEW.import_id IS DISTINCT FROM OLD.import_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'Raw imported values of data record % cannot be changed', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER data_records_protect_raw BEFORE UPDATE ON data_records FOR EACH ROW EXECUTE FUNCTION lm_protect_raw_record();
