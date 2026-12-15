-- Custom SQL for the RBAC foundation (constraints, backfills). Additive only: no row is deleted or rewritten
-- except filling new nullable columns.

-- One active assignment per person, campaign/project and function; history rows keep removed_at.
CREATE UNIQUE INDEX "campaign_members_active_uq" ON "campaign_members" ("campaign_id", "user_id", "function") WHERE "removed_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "data_project_members_active_uq" ON "data_project_members" ("project_id", "user_id", "function") WHERE "removed_at" IS NULL;--> statement-breakpoint
ALTER TABLE "campaign_members" ADD CONSTRAINT "campaign_members_function_ck" CHECK ("function" IN ('qa', 'validation', 'database', 'email', 'calling', 'sdr', 'general'));--> statement-breakpoint
ALTER TABLE "data_project_members" ADD CONSTRAINT "data_project_members_function_ck" CHECK ("function" IN ('qc'));--> statement-breakpoint
ALTER TABLE "access_reviews" ADD CONSTRAINT "access_reviews_decision_ck" CHECK ("decision" IN ('keep', 'changed', 'revoke'));--> statement-breakpoint
CREATE INDEX "leads_qa_assignee_idx" ON "leads" ("qa_assignee_id") WHERE "qa_assignee_id" IS NOT NULL;--> statement-breakpoint

-- Twelfth department.
INSERT INTO "departments" ("id", "tenant_id", "name", "created_at")
SELECT gen_random_uuid(), t.id, 'Administration & IT', now() FROM "tenants" t
ON CONFLICT DO NOTHING;--> statement-breakpoint

-- Department of each default role (custom roles stay unassigned until an administrator sets one).
UPDATE "roles" r SET "department_id" = d.id
FROM "departments" d
WHERE d.tenant_id = r.tenant_id AND r.department_id IS NULL AND r.is_system AND d.name = CASE r.key
    when 'super_admin' then 'Administration & IT'
    when 'management' then 'Management'
    when 'sales_manager' then 'Sales & Business Development'
    when 'account_manager' then 'Account Management'
    when 'campaign_manager' then 'Campaign Operations'
    when 'operations_manager' then 'Campaign Operations'
    when 'team_leader' then 'Telemarketing'
    when 'database_manager' then 'Database & Audience Development'
    when 'database_executive' then 'Database & Audience Development'
    when 'email_executive' then 'Email Marketing'
    when 'telemarketing_executive' then 'Telemarketing'
    when 'sdr' then 'SDR / Lead Qualification'
    when 'qa_manager' then 'Quality Assurance'
    when 'qa_analyst' then 'Quality Assurance'
    when 'data_qc_analyst' then 'Quality Assurance'
    when 'qc_manager' then 'Quality Assurance'
    when 'data_validator' then 'Data Validation'
    when 'finance' then 'Reporting & Finance'
    when 'auditor' then 'Reporting & Finance'
  END;--> statement-breakpoint

-- Every default-role grant that exists today counts as already applied, so a later removal is respected by sync.
INSERT INTO "role_sync_ledger" ("role_id", "permission_key", "applied_at")
SELECT rp.role_id, rp.permission_key, now() FROM "role_permissions" rp JOIN "roles" r ON r.id = rp.role_id WHERE r.is_system
ON CONFLICT DO NOTHING;
