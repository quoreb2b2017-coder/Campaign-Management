-- Campaign catalogue: constraints, immutable internal campaign IDs, and mapping of historical campaign types.

-- One brand record per tenant: same name (case-insensitive) or same root domain is the same end client.
CREATE UNIQUE INDEX IF NOT EXISTS end_clients_tenant_name_uq ON end_clients (tenant_id, lower(name));--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS end_clients_tenant_root_domain_uq ON end_clients (tenant_id, root_domain) WHERE root_domain IS NOT NULL;--> statement-breakpoint
ALTER TABLE end_clients ADD CONSTRAINT end_clients_status_chk CHECK (status IN ('active', 'inactive'));--> statement-breakpoint
ALTER TABLE advertiser_end_clients ADD CONSTRAINT advertiser_end_clients_status_chk CHECK (status IN ('active', 'inactive'));--> statement-breakpoint
ALTER TABLE qualification_models ADD CONSTRAINT qualification_models_framework_chk CHECK (framework IN ('mql', 'sql', 'sal', 'bant', 'appointment', 'content', 'abm', 'custom'));--> statement-breakpoint
ALTER TABLE qualification_models ADD CONSTRAINT qualification_models_components_chk CHECK (jsonb_typeof(components) = 'array');--> statement-breakpoint
ALTER TABLE campaign_types ADD CONSTRAINT campaign_types_workflow_chk CHECK (jsonb_typeof(workflow) = 'array');--> statement-breakpoint

-- The internal campaign ID (campaigns.code) never changes once assigned.
CREATE OR REPLACE FUNCTION lm_campaign_code_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code THEN
    RAISE EXCEPTION 'The internal campaign ID % cannot be changed', OLD.code USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS campaigns_code_immutable ON campaigns;--> statement-breakpoint
CREATE TRIGGER campaigns_code_immutable BEFORE UPDATE OF code ON campaigns FOR EACH ROW EXECUTE FUNCTION lm_campaign_code_immutable();--> statement-breakpoint

-- Historical campaign types become catalogue records with their original labels, so existing campaigns keep
-- displaying exactly what they showed before. Unknown codes are kept too (never dropped without a mapping).
INSERT INTO campaign_types (id, tenant_id, code, label, position, active, is_system, workflow, field_requirements)
SELECT gen_random_uuid(), x.tenant_id, x.type,
       coalesce(l.label, initcap(replace(x.type, '_', ' '))),
       coalesce(l.pos, 900), true, l.label IS NOT NULL, '[]'::jsonb,
       CASE WHEN x.type IN ('content_syndication', 'multi_touch') THEN '{"asset":"required"}'::jsonb ELSE '{}'::jsonb END
FROM (SELECT DISTINCT tenant_id, type FROM campaigns) x
LEFT JOIN (VALUES
  ('content_syndication', 'Content Syndication', 10), ('email_marketing', 'Email Marketing', 20), ('lead_generation', 'Lead Generation', 30),
  ('telemarketing', 'Telemarketing', 40), ('appointment_setting', 'Appointment Setting', 50), ('mql', 'MQL Generation', 60),
  ('sql', 'SQL Generation', 70), ('sales_qualified_opportunity', 'Sales Qualified Opportunities', 80), ('abm', 'ABM', 90),
  ('abx', 'ABX', 100), ('intent_based', 'Intent-Based', 110), ('multi_touch', 'Multi-Touch', 120), ('custom', 'Custom', 130)
) AS l(code, label, pos) ON l.code = x.type
ON CONFLICT (tenant_id, code) DO NOTHING;--> statement-breakpoint

UPDATE campaigns c SET campaign_type_id = t.id
FROM campaign_types t
WHERE t.tenant_id = c.tenant_id AND t.code = c.type AND c.campaign_type_id IS NULL;
