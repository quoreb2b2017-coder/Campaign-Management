-- =====================================================================
-- Leadsmatics: complete database schema for Supabase
-- Generated from packages/db/migrations (do not edit here; edit the migrations).
--
-- How to use: Supabase Dashboard > SQL Editor > New query > paste this whole
-- file > Run. Run it once, on an empty project.
--
-- It is the same as  "npm run db:migrate":  it also records the migrations as
-- applied, so a later "npm run db:migrate" will not run them again.
-- After this, create the first admin with:  npm run db:seed
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- Migration 0000_init
-- ---------------------------------------------------------------------
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"industry" text,
	"employee_size" text,
	"revenue_range" text,
	"country" text,
	"phone" text,
	"linkedin_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "allocation_exceptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"extra_quantity" integer NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "allocations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"user_id" uuid,
	"team_id" uuid,
	"model" text NOT NULL,
	"quantity" integer NOT NULL,
	"daily_limit" integer,
	"due_on" date,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "audit_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"summary" text,
	"before" jsonb,
	"after" jsonb,
	"ip" text,
	"user_agent" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"prev_hash" text NOT NULL,
	"row_hash" text NOT NULL
);
CREATE TABLE "call_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"disposition" text NOT NULL,
	"notes" text,
	"duration_seconds" integer,
	"follow_up_at" timestamp with time zone,
	"recording_ref" text,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "campaign_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"url" text,
	"title" text,
	"description" text,
	"touchpoint_number" integer DEFAULT 1 NOT NULL,
	"asset_version" integer DEFAULT 1 NOT NULL,
	"activates_on" date,
	"expires_on" date,
	"approval_status" text DEFAULT 'pending' NOT NULL,
	"owner_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "campaign_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"actor_id" uuid,
	"event_type" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "campaign_questions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"text" text NOT NULL,
	"type" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"mandatory" boolean DEFAULT false NOT NULL,
	"weight" numeric(6, 2) DEFAULT '0' NOT NULL,
	"disqualify_on" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"touchpoint_number" integer DEFAULT 1 NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "campaign_spec_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"lead_fields" jsonb NOT NULL,
	"qualification" jsonb NOT NULL,
	"validation" jsonb NOT NULL,
	"operational" jsonb NOT NULL,
	"change_note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"client_id" uuid NOT NULL,
	"insertion_order_id" uuid,
	"external_campaign_id" text,
	"type" text NOT NULL,
	"category" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"status_reason" text,
	"owner_id" uuid,
	"account_manager_id" uuid,
	"campaign_manager_id" uuid,
	"operations_manager_id" uuid,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"first_delivery_on" date,
	"delivery_frequency" text DEFAULT 'weekly' NOT NULL,
	"timezone" text DEFAULT 'America/Chicago' NOT NULL,
	"targeting" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"description" text,
	"target_quantity" integer NOT NULL,
	"contracted_quantity" integer,
	"cpl" numeric(12, 2) NOT NULL,
	"budget" numeric(12, 2),
	"currency" text DEFAULT 'USD' NOT NULL,
	"billing_model" text DEFAULT 'cpl' NOT NULL,
	"payment_terms" text,
	"daily_cap" integer,
	"weekly_cap" integer,
	"monthly_cap" integer,
	"weekend_delivery" boolean DEFAULT false NOT NULL,
	"client_approval_required" boolean DEFAULT false NOT NULL,
	"lead_approval_required" boolean DEFAULT true NOT NULL,
	"duplicate_policy" text,
	"replacement_policy" text,
	"rejection_window_days" integer DEFAULT 14 NOT NULL,
	"workflow" jsonb NOT NULL,
	"active_spec_version_id" uuid,
	"delivery_schema_version_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"website" text,
	"industry" text,
	"country" text,
	"account_manager_id" uuid,
	"billing_email" text,
	"notes" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"account_id" uuid,
	"first_name" text,
	"last_name" text,
	"email" text,
	"email_hash" text,
	"job_title" text,
	"job_function" text,
	"seniority" text,
	"department" text,
	"direct_phone" text,
	"mobile_phone" text,
	"company_address" text,
	"city" text,
	"state" text,
	"postal_code" text,
	"country" text,
	"timezone" text,
	"linkedin_url" text,
	"source" text DEFAULT 'quore_database' NOT NULL,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_verified_at" timestamp with time zone,
	"is_dnc" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "counters" (
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"year" integer NOT NULL,
	"value" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "counters_tenant_id_name_year_pk" PRIMARY KEY("tenant_id","name","year")
);
CREATE TABLE "delivery_batch_leads" (
	"batch_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"lead_version_no" integer NOT NULL,
	"status" text DEFAULT 'included' NOT NULL,
	"client_decision" text,
	"reason_code" text,
	"note" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "delivery_batch_leads_batch_id_lead_id_pk" PRIMARY KEY("batch_id","lead_id")
);
CREATE TABLE "delivery_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"campaign_id" uuid NOT NULL,
	"schema_version_id" uuid NOT NULL,
	"status" text DEFAULT 'pending_approval' NOT NULL,
	"lead_count" integer DEFAULT 0 NOT NULL,
	"file_key" text,
	"file_name" text,
	"file_sha256" text,
	"delivery_method" text DEFAULT 'download' NOT NULL,
	"excluded" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"generated_by" uuid NOT NULL,
	"approved_by" uuid,
	"released_at" timestamp with time zone,
	"client_status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "delivery_schema_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"schema_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"file_format" text DEFAULT 'csv' NOT NULL,
	"file_name_pattern" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"frozen_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "delivery_schemas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"client_id" uuid,
	"is_template" boolean DEFAULT false NOT NULL,
	"derived_from_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"file_key" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"approval_status" text DEFAULT 'pending' NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid,
	"client_id" uuid,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"is_sensitive" boolean DEFAULT false NOT NULL,
	"current_version" integer DEFAULT 1 NOT NULL,
	"expires_on" date,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "field_mappings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"schema_version_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"client_column" text NOT NULL,
	"source_field_key" text,
	"static_value" text,
	"transform" jsonb,
	"is_mandatory" boolean DEFAULT false NOT NULL
);
CREATE TABLE "import_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"file_key" text NOT NULL,
	"source" text NOT NULL,
	"mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"created_count" integer DEFAULT 0 NOT NULL,
	"duplicate_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
CREATE TABLE "insertion_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"io_number" text NOT NULL,
	"contracted_quantity" integer NOT NULL,
	"cpl" numeric(12, 2) NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"payment_terms" text,
	"starts_on" date,
	"ends_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "lead_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"from_stage" text,
	"to_stage" text,
	"from_status" text,
	"to_status" text,
	"actor_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "lead_versions" (
	"lead_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"tenant_id" uuid NOT NULL,
	"data" jsonb NOT NULL,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_versions_lead_id_version_no_pk" PRIMARY KEY("lead_id","version_no")
);
CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"campaign_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"account_id" uuid,
	"spec_version_id" uuid,
	"touchpoint_number" integer DEFAULT 1 NOT NULL,
	"replaces_lead_id" uuid,
	"stage" text DEFAULT 'sourced' NOT NULL,
	"stage_status" text DEFAULT 'pending' NOT NULL,
	"close_reason" text,
	"assigned_user_id" uuid,
	"submitted_by" uuid,
	"source" text NOT NULL,
	"current_version_no" integer DEFAULT 0 NOT NULL,
	"custom_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"qualification_score" numeric(6, 2),
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_disposition" text,
	"next_follow_up_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"client_decision" text,
	"client_reason_code" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"link" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "qa_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"lead_version_no" integer NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "role_permissions" (
	"role_id" uuid NOT NULL,
	"permission_key" text NOT NULL,
	"scope" text DEFAULT 'global' NOT NULL,
	CONSTRAINT "role_permissions_role_id_permission_key_pk" PRIMARY KEY("role_id","permission_key")
);
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text,
	"name" text NOT NULL,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "spec_acknowledgments" (
	"spec_version_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spec_acknowledgments_spec_version_id_user_id_pk" PRIMARY KEY("spec_version_id","user_id")
);
CREATE TABLE "team_members" (
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "team_members_team_id_user_id_pk" PRIMARY KEY("team_id","user_id")
);
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"department_id" uuid,
	"leader_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "user_roles" (
	"user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	CONSTRAINT "user_roles_user_id_role_id_pk" PRIMARY KEY("user_id","role_id")
);
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"employee_code" text NOT NULL,
	"password_hash" text,
	"keycloak_subject" text,
	"department_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"must_change_password" boolean DEFAULT false NOT NULL,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"sessions_revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "validation_results" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"validator_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"checks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "allocation_exceptions" ADD CONSTRAINT "allocation_exceptions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "allocation_exceptions" ADD CONSTRAINT "allocation_exceptions_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "allocation_exceptions" ADD CONSTRAINT "allocation_exceptions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "call_attempts" ADD CONSTRAINT "call_attempts_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "call_attempts" ADD CONSTRAINT "call_attempts_agent_id_users_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaign_assets" ADD CONSTRAINT "campaign_assets_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaign_assets" ADD CONSTRAINT "campaign_assets_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaign_events" ADD CONSTRAINT "campaign_events_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaign_events" ADD CONSTRAINT "campaign_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaign_questions" ADD CONSTRAINT "campaign_questions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaign_spec_versions" ADD CONSTRAINT "campaign_spec_versions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaign_spec_versions" ADD CONSTRAINT "campaign_spec_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_insertion_order_id_insertion_orders_id_fk" FOREIGN KEY ("insertion_order_id") REFERENCES "public"."insertion_orders"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_account_manager_id_users_id_fk" FOREIGN KEY ("account_manager_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_campaign_manager_id_users_id_fk" FOREIGN KEY ("campaign_manager_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_operations_manager_id_users_id_fk" FOREIGN KEY ("operations_manager_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "clients" ADD CONSTRAINT "clients_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "clients" ADD CONSTRAINT "clients_account_manager_id_users_id_fk" FOREIGN KEY ("account_manager_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_batch_leads" ADD CONSTRAINT "delivery_batch_leads_batch_id_delivery_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."delivery_batches"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_batch_leads" ADD CONSTRAINT "delivery_batch_leads_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_batch_leads" ADD CONSTRAINT "delivery_batch_leads_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_batches" ADD CONSTRAINT "delivery_batches_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_batches" ADD CONSTRAINT "delivery_batches_schema_version_id_delivery_schema_versions_id_fk" FOREIGN KEY ("schema_version_id") REFERENCES "public"."delivery_schema_versions"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_batches" ADD CONSTRAINT "delivery_batches_generated_by_users_id_fk" FOREIGN KEY ("generated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_batches" ADD CONSTRAINT "delivery_batches_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_schema_versions" ADD CONSTRAINT "delivery_schema_versions_schema_id_delivery_schemas_id_fk" FOREIGN KEY ("schema_id") REFERENCES "public"."delivery_schemas"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_schema_versions" ADD CONSTRAINT "delivery_schema_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_schemas" ADD CONSTRAINT "delivery_schemas_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "delivery_schemas" ADD CONSTRAINT "delivery_schemas_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "departments" ADD CONSTRAINT "departments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "documents" ADD CONSTRAINT "documents_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "documents" ADD CONSTRAINT "documents_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "field_mappings" ADD CONSTRAINT "field_mappings_schema_version_id_delivery_schema_versions_id_fk" FOREIGN KEY ("schema_version_id") REFERENCES "public"."delivery_schema_versions"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "insertion_orders" ADD CONSTRAINT "insertion_orders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "insertion_orders" ADD CONSTRAINT "insertion_orders_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lead_versions" ADD CONSTRAINT "lead_versions_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lead_versions" ADD CONSTRAINT "lead_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "qa_reviews" ADD CONSTRAINT "qa_reviews_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "qa_reviews" ADD CONSTRAINT "qa_reviews_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "spec_acknowledgments" ADD CONSTRAINT "spec_acknowledgments_spec_version_id_campaign_spec_versions_id_fk" FOREIGN KEY ("spec_version_id") REFERENCES "public"."campaign_spec_versions"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "spec_acknowledgments" ADD CONSTRAINT "spec_acknowledgments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "teams" ADD CONSTRAINT "teams_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "teams" ADD CONSTRAINT "teams_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "teams" ADD CONSTRAINT "teams_leader_id_users_id_fk" FOREIGN KEY ("leader_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "users" ADD CONSTRAINT "users_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "validation_results" ADD CONSTRAINT "validation_results_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "validation_results" ADD CONSTRAINT "validation_results_validator_id_users_id_fk" FOREIGN KEY ("validator_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
CREATE UNIQUE INDEX "accounts_tenant_domain_uq" ON "accounts" USING btree ("tenant_id","domain");
CREATE INDEX "allocations_campaign_idx" ON "allocations" USING btree ("campaign_id");
CREATE INDEX "allocations_user_idx" ON "allocations" USING btree ("user_id");
CREATE INDEX "audit_tenant_time_idx" ON "audit_logs" USING btree ("tenant_id","occurred_at");
CREATE INDEX "audit_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id");
CREATE INDEX "call_attempts_lead_idx" ON "call_attempts" USING btree ("lead_id","created_at");
CREATE INDEX "call_attempts_agent_idx" ON "call_attempts" USING btree ("agent_id","created_at");
CREATE INDEX "campaign_events_campaign_idx" ON "campaign_events" USING btree ("campaign_id","created_at");
CREATE UNIQUE INDEX "spec_campaign_version_uq" ON "campaign_spec_versions" USING btree ("campaign_id","version_no");
CREATE UNIQUE INDEX "campaigns_tenant_code_uq" ON "campaigns" USING btree ("tenant_id","code");
CREATE INDEX "campaigns_status_idx" ON "campaigns" USING btree ("tenant_id","status","ends_on");
CREATE INDEX "campaigns_client_idx" ON "campaigns" USING btree ("client_id");
CREATE UNIQUE INDEX "clients_tenant_code_uq" ON "clients" USING btree ("tenant_id","code");
CREATE UNIQUE INDEX "clients_tenant_name_uq" ON "clients" USING btree ("tenant_id","name");
CREATE UNIQUE INDEX "contacts_tenant_email_uq" ON "contacts" USING btree ("tenant_id","email");
CREATE INDEX "contacts_account_idx" ON "contacts" USING btree ("account_id");
CREATE INDEX "contacts_email_hash_idx" ON "contacts" USING btree ("tenant_id","email_hash");
CREATE UNIQUE INDEX "one_delivery_per_lead" ON "delivery_batch_leads" USING btree ("lead_id") WHERE status <> 'voided';
CREATE UNIQUE INDEX "batches_tenant_code_uq" ON "delivery_batches" USING btree ("tenant_id","code");
CREATE INDEX "batches_campaign_idx" ON "delivery_batches" USING btree ("campaign_id");
CREATE UNIQUE INDEX "dsv_schema_version_uq" ON "delivery_schema_versions" USING btree ("schema_id","version_no");
CREATE UNIQUE INDEX "departments_tenant_name_uq" ON "departments" USING btree ("tenant_id","name");
CREATE UNIQUE INDEX "document_versions_uq" ON "document_versions" USING btree ("document_id","version_no");
CREATE INDEX "documents_campaign_idx" ON "documents" USING btree ("campaign_id");
CREATE UNIQUE INDEX "field_mappings_pos_uq" ON "field_mappings" USING btree ("schema_version_id","position");
CREATE UNIQUE INDEX "io_tenant_number_uq" ON "insertion_orders" USING btree ("tenant_id","io_number");
CREATE INDEX "lead_events_lead_idx" ON "lead_events" USING btree ("lead_id","occurred_at");
CREATE INDEX "lead_events_campaign_idx" ON "lead_events" USING btree ("campaign_id","event_type","occurred_at");
CREATE INDEX "lead_events_actor_idx" ON "lead_events" USING btree ("actor_id","occurred_at");
CREATE UNIQUE INDEX "leads_campaign_contact_uq" ON "leads" USING btree ("campaign_id","contact_id");
CREATE UNIQUE INDEX "leads_tenant_code_uq" ON "leads" USING btree ("tenant_id","code");
CREATE INDEX "leads_campaign_stage_idx" ON "leads" USING btree ("campaign_id","stage","stage_status");
CREATE INDEX "leads_assignee_idx" ON "leads" USING btree ("assigned_user_id","stage");
CREATE INDEX "leads_account_idx" ON "leads" USING btree ("account_id","campaign_id");
CREATE INDEX "notifications_user_idx" ON "notifications" USING btree ("user_id","read_at");
CREATE INDEX "qa_reviews_lead_idx" ON "qa_reviews" USING btree ("lead_id");
CREATE UNIQUE INDEX "roles_tenant_name_uq" ON "roles" USING btree ("tenant_id","name");
CREATE INDEX "team_members_user_idx" ON "team_members" USING btree ("user_id");
CREATE UNIQUE INDEX "users_tenant_email_uq" ON "users" USING btree ("tenant_id","email");
CREATE UNIQUE INDEX "users_tenant_code_uq" ON "users" USING btree ("tenant_id","employee_code");
CREATE UNIQUE INDEX "users_keycloak_uq" ON "users" USING btree ("keycloak_subject");
CREATE INDEX "validation_results_lead_idx" ON "validation_results" USING btree ("lead_id");

-- ---------------------------------------------------------------------
-- Migration 0001_hardening
-- ---------------------------------------------------------------------
-- History tables are append-only: no UPDATE or DELETE, whatever role connects.
CREATE OR REPLACE FUNCTION lm_block_history_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
CREATE TRIGGER lead_events_append_only BEFORE UPDATE OR DELETE ON lead_events FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
CREATE TRIGGER lead_versions_append_only BEFORE UPDATE OR DELETE ON lead_versions FOR EACH ROW EXECUTE FUNCTION lm_block_history_change();
-- A delivery format version cannot change once a batch has used it.
CREATE OR REPLACE FUNCTION lm_block_frozen_schema() RETURNS trigger AS $$
BEGIN
  IF OLD.frozen_at IS NOT NULL AND (NEW.file_format IS DISTINCT FROM OLD.file_format OR NEW.file_name_pattern IS DISTINCT FROM OLD.file_name_pattern) THEN
    RAISE EXCEPTION 'Delivery format version % is frozen', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER delivery_schema_versions_frozen BEFORE UPDATE ON delivery_schema_versions FOR EACH ROW EXECUTE FUNCTION lm_block_frozen_schema();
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
CREATE TRIGGER field_mappings_frozen BEFORE INSERT OR UPDATE OR DELETE ON field_mappings FOR EACH ROW EXECUTE FUNCTION lm_block_frozen_mappings();
-- A closed lead must say why.
ALTER TABLE leads ADD CONSTRAINT leads_close_reason_ck CHECK (stage <> 'closed' OR close_reason IS NOT NULL);
ALTER TABLE allocations ADD CONSTRAINT allocations_target_ck CHECK (num_nonnulls(user_id, team_id) = 1 AND quantity >= 0);
ALTER TABLE allocation_exceptions ADD CONSTRAINT allocation_exceptions_four_eyes_ck CHECK (decided_by IS NULL OR decided_by <> requested_by);

-- ---------------------------------------------------------------------
-- Migration 0002_suppressions
-- ---------------------------------------------------------------------
CREATE TABLE "suppressions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"client_id" uuid,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
CREATE INDEX "suppressions_lookup_idx" ON "suppressions" USING btree ("tenant_id","kind","value");

-- ---------------------------------------------------------------------
-- Lock the Supabase Data API: row level security on, no policies.
-- (The app connects as the table owner and is not affected.)
-- ---------------------------------------------------------------------
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and not rowsecurity loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Record the migrations as applied (same bookkeeping npm run db:migrate uses)
-- ---------------------------------------------------------------------
create schema if not exists drizzle;
create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint);
insert into drizzle.__drizzle_migrations (hash, created_at) values
  ('15f5e26ea205561b3a6dd853c08539fbd79a518b409237f46442a795e46dc00e', 1794551636704),
  ('3891d095792be52d4d566ed62065f43498293e0d65fb7234315dca47d24358e9', 1794551652368),
  ('19636d1c010dbb6a9f7baccfe2aa26cad1e59a5d63d76a02ca078ff82a3e8dd6', 1794551725901);

commit;
