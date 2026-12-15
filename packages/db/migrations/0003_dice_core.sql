CREATE TABLE "data_corrections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"field" text NOT NULL,
	"old_value" text,
	"new_value" text,
	"source" text NOT NULL,
	"reason" text,
	"status" text DEFAULT 'proposed' NOT NULL,
	"ai_model" text,
	"proposed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "data_dns_cache" (
	"domain" text PRIMARY KEY NOT NULL,
	"domain_exists" boolean,
	"mx" boolean,
	"error" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_duplicate_groups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"job_id" uuid,
	"group_key" text NOT NULL,
	"level" text NOT NULL,
	"band" text NOT NULL,
	"confidence" numeric(4, 3) NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolution" text,
	"survivor_record_id" uuid,
	"note" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_duplicate_members" (
	"group_id" uuid NOT NULL,
	"member_key" text NOT NULL,
	"record_id" uuid,
	"contact_id" uuid,
	"match_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"conflict_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"score" numeric(4, 3),
	CONSTRAINT "data_duplicate_members_group_id_member_key_pk" PRIMARY KEY("group_id","member_key")
);
--> statement-breakpoint
CREATE TABLE "data_enrichment_cache" (
	"tenant_id" uuid NOT NULL,
	"provider_key" text NOT NULL,
	"lookup_type" text NOT NULL,
	"lookup_key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_enrichment_cache_tenant_id_provider_key_lookup_type_lookup_key_pk" PRIMARY KEY("tenant_id","provider_key","lookup_type","lookup_key")
);
--> statement-breakpoint
CREATE TABLE "data_enrichment_providers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"priority" integer DEFAULT 50 NOT NULL,
	"daily_limit" integer,
	"per_project_limit" integer,
	"sends_personal_data" boolean DEFAULT false NOT NULL,
	"data_processing_note" text,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"credential_enc" text,
	"credential_set_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_enrichment_results" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"job_id" uuid,
	"field" text NOT NULL,
	"previous_value" text,
	"candidate_value" text NOT NULL,
	"provider_key" text NOT NULL,
	"provider_version" text,
	"source_ref" text,
	"retrieved_at" timestamp with time zone NOT NULL,
	"source_date" timestamp with time zone,
	"confidence" numeric(4, 3) NOT NULL,
	"verification_status" text DEFAULT 'unverified' NOT NULL,
	"proposal" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"ai_generated" boolean DEFAULT false NOT NULL,
	"ai_model" text,
	"note" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_enrichment_usage" (
	"tenant_id" uuid NOT NULL,
	"provider_key" text NOT NULL,
	"project_id" uuid NOT NULL,
	"day" date NOT NULL,
	"lookups" integer DEFAULT 0 NOT NULL,
	"cache_hits" integer DEFAULT 0 NOT NULL,
	"credits" numeric(12, 2) DEFAULT '0' NOT NULL,
	CONSTRAINT "data_enrichment_usage_tenant_id_provider_key_project_id_day_pk" PRIMARY KEY("tenant_id","provider_key","project_id","day")
);
--> statement-breakpoint
CREATE TABLE "data_exports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"job_id" uuid,
	"format" text NOT NULL,
	"scope" text NOT NULL,
	"include_raw" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"file_key" text,
	"file_sha256" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"download_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_field_provenance" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"field" text NOT NULL,
	"previous_value" text,
	"new_value" text,
	"origin" text NOT NULL,
	"ref_id" text,
	"provider" text,
	"confidence" numeric(4, 3),
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"file_key" text NOT NULL,
	"file_sha256" text NOT NULL,
	"file_size" bigint NOT NULL,
	"format" text NOT NULL,
	"encoding" text,
	"delimiter" text,
	"sheet_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sheet_name" text,
	"headers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"preview" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"parsed_rows" integer DEFAULT 0 NOT NULL,
	"error_rows" integer DEFAULT 0 NOT NULL,
	"row_errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parsed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "data_issues" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"field" text NOT NULL,
	"code" text NOT NULL,
	"severity" text NOT NULL,
	"message" text NOT NULL,
	"suggestion" text,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid
);
--> statement-breakpoint
CREATE TABLE "data_job_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"level" text DEFAULT 'info' NOT NULL,
	"message" text NOT NULL,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid,
	"import_id" uuid,
	"type" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"idempotency_key" text NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"checkpoint" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"result" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cancel_requested" boolean DEFAULT false NOT NULL,
	"requested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "data_mapping_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"client_id" uuid,
	"name" text NOT NULL,
	"mapping" jsonb NOT NULL,
	"custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_merge_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"survivor_record_id" uuid NOT NULL,
	"merged_record_ids" jsonb NOT NULL,
	"survivor_before" jsonb NOT NULL,
	"merged_before" jsonb NOT NULL,
	"field_choices" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text,
	"actor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reversed_at" timestamp with time zone,
	"reversed_by" uuid,
	"reverse_note" text
);
--> statement-breakpoint
CREATE TABLE "data_profiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"import_id" uuid,
	"job_id" uuid,
	"row_count" integer NOT NULL,
	"profile" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"workflow" text DEFAULT 'standalone' NOT NULL,
	"client_id" uuid,
	"campaign_id" uuid,
	"rule_version_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "data_qc_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"comment" text,
	"reason" text,
	"batch_id" uuid,
	"exceptions_acknowledged" integer,
	"reviewer_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"row_no" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"source" jsonb NOT NULL,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"std" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"current" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"state" text DEFAULT 'IMPORTED' NOT NULL,
	"email_norm" text,
	"email_domain" text,
	"phone_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"company_domain" text,
	"linkedin_person" text,
	"first_key" text,
	"last_key" text,
	"company_key" text,
	"country_iso2" text,
	"email_status" text,
	"phone_status" text,
	"quality_score" smallint,
	"grade" text,
	"score_breakdown" jsonb,
	"verification_confidence" numeric(4, 2),
	"enrichment_status" text DEFAULT 'NOT_REQUIRED' NOT NULL,
	"enrichment_completeness" numeric(4, 2),
	"screening_status" text DEFAULT 'unscreened' NOT NULL,
	"screened_at" timestamp with time zone,
	"dup_status" text DEFAULT 'none' NOT NULL,
	"duplicate_of_id" uuid,
	"qc_status" text DEFAULT 'pending' NOT NULL,
	"qc_at" timestamp with time zone,
	"qc_by" uuid,
	"contact_id" uuid,
	"account_id" uuid,
	"lead_id" uuid,
	"issue_count" integer DEFAULT 0 NOT NULL,
	"error_issue_count" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_rule_sets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_rule_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"rule_set_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"content" jsonb NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_screenings" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid,
	"record_id" uuid,
	"lead_id" uuid,
	"contact_id" uuid,
	"stage" text NOT NULL,
	"result" text NOT NULL,
	"matches" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"actor_id" uuid,
	"job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dnc_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"scope" text DEFAULT 'global' NOT NULL,
	"client_id" uuid,
	"campaign_id" uuid,
	"kind" text NOT NULL,
	"match_key" text NOT NULL,
	"display_hint" text,
	"country" text,
	"source" text NOT NULL,
	"jurisdiction" text,
	"reason" text,
	"status" text DEFAULT 'active' NOT NULL,
	"import_id" uuid,
	"lead_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deactivation_requested_by" uuid,
	"deactivation_requested_at" timestamp with time zone,
	"deactivation_reason" text,
	"deactivated_by" uuid,
	"deactivated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "dnc_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"file_sha256" text NOT NULL,
	"scope" text NOT NULL,
	"client_id" uuid,
	"campaign_id" uuid,
	"source" text NOT NULL,
	"jurisdiction" text,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"added" integer DEFAULT 0 NOT NULL,
	"duplicates" integer DEFAULT 0 NOT NULL,
	"invalid" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppression_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"file_sha256" text NOT NULL,
	"scope" text NOT NULL,
	"client_id" uuid,
	"campaign_id" uuid,
	"source" text,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"added" integer DEFAULT 0 NOT NULL,
	"duplicates" integer DEFAULT 0 NOT NULL,
	"invalid" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN "campaign_id" uuid;--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN "match_key" text;--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN "display_hint" text;--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN "jurisdiction" text;--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN "import_id" uuid;--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN "deactivated_by" uuid;--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN "deactivated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "suppressions" ADD COLUMN "deactivation_reason" text;--> statement-breakpoint
ALTER TABLE "data_corrections" ADD CONSTRAINT "data_corrections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_corrections" ADD CONSTRAINT "data_corrections_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_corrections" ADD CONSTRAINT "data_corrections_record_id_data_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."data_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_corrections" ADD CONSTRAINT "data_corrections_proposed_by_users_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_corrections" ADD CONSTRAINT "data_corrections_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_duplicate_groups" ADD CONSTRAINT "data_duplicate_groups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_duplicate_groups" ADD CONSTRAINT "data_duplicate_groups_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_duplicate_groups" ADD CONSTRAINT "data_duplicate_groups_job_id_data_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."data_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_duplicate_groups" ADD CONSTRAINT "data_duplicate_groups_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_duplicate_members" ADD CONSTRAINT "data_duplicate_members_group_id_data_duplicate_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."data_duplicate_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_duplicate_members" ADD CONSTRAINT "data_duplicate_members_record_id_data_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."data_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_duplicate_members" ADD CONSTRAINT "data_duplicate_members_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_enrichment_cache" ADD CONSTRAINT "data_enrichment_cache_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_enrichment_providers" ADD CONSTRAINT "data_enrichment_providers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_enrichment_providers" ADD CONSTRAINT "data_enrichment_providers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_enrichment_results" ADD CONSTRAINT "data_enrichment_results_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_enrichment_results" ADD CONSTRAINT "data_enrichment_results_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_enrichment_results" ADD CONSTRAINT "data_enrichment_results_record_id_data_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."data_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_enrichment_results" ADD CONSTRAINT "data_enrichment_results_job_id_data_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."data_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_enrichment_results" ADD CONSTRAINT "data_enrichment_results_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_enrichment_usage" ADD CONSTRAINT "data_enrichment_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_enrichment_usage" ADD CONSTRAINT "data_enrichment_usage_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_exports" ADD CONSTRAINT "data_exports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_exports" ADD CONSTRAINT "data_exports_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_exports" ADD CONSTRAINT "data_exports_job_id_data_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."data_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_exports" ADD CONSTRAINT "data_exports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_field_provenance" ADD CONSTRAINT "data_field_provenance_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_field_provenance" ADD CONSTRAINT "data_field_provenance_record_id_data_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."data_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_field_provenance" ADD CONSTRAINT "data_field_provenance_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_imports" ADD CONSTRAINT "data_imports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_imports" ADD CONSTRAINT "data_imports_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_imports" ADD CONSTRAINT "data_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_issues" ADD CONSTRAINT "data_issues_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_issues" ADD CONSTRAINT "data_issues_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_issues" ADD CONSTRAINT "data_issues_record_id_data_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."data_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_issues" ADD CONSTRAINT "data_issues_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_job_events" ADD CONSTRAINT "data_job_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_job_events" ADD CONSTRAINT "data_job_events_job_id_data_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."data_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_jobs" ADD CONSTRAINT "data_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_jobs" ADD CONSTRAINT "data_jobs_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_jobs" ADD CONSTRAINT "data_jobs_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_jobs" ADD CONSTRAINT "data_jobs_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_mapping_templates" ADD CONSTRAINT "data_mapping_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_mapping_templates" ADD CONSTRAINT "data_mapping_templates_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_mapping_templates" ADD CONSTRAINT "data_mapping_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_merge_history" ADD CONSTRAINT "data_merge_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_merge_history" ADD CONSTRAINT "data_merge_history_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_merge_history" ADD CONSTRAINT "data_merge_history_group_id_data_duplicate_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."data_duplicate_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_merge_history" ADD CONSTRAINT "data_merge_history_survivor_record_id_data_records_id_fk" FOREIGN KEY ("survivor_record_id") REFERENCES "public"."data_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_merge_history" ADD CONSTRAINT "data_merge_history_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_merge_history" ADD CONSTRAINT "data_merge_history_reversed_by_users_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_profiles" ADD CONSTRAINT "data_profiles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_profiles" ADD CONSTRAINT "data_profiles_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_profiles" ADD CONSTRAINT "data_profiles_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_profiles" ADD CONSTRAINT "data_profiles_job_id_data_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."data_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_projects" ADD CONSTRAINT "data_projects_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_projects" ADD CONSTRAINT "data_projects_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_projects" ADD CONSTRAINT "data_projects_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_projects" ADD CONSTRAINT "data_projects_rule_version_id_data_rule_versions_id_fk" FOREIGN KEY ("rule_version_id") REFERENCES "public"."data_rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_projects" ADD CONSTRAINT "data_projects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_qc_reviews" ADD CONSTRAINT "data_qc_reviews_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_qc_reviews" ADD CONSTRAINT "data_qc_reviews_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_qc_reviews" ADD CONSTRAINT "data_qc_reviews_record_id_data_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."data_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_qc_reviews" ADD CONSTRAINT "data_qc_reviews_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_records" ADD CONSTRAINT "data_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_records" ADD CONSTRAINT "data_records_project_id_data_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."data_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_records" ADD CONSTRAINT "data_records_import_id_data_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."data_imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_records" ADD CONSTRAINT "data_records_qc_by_users_id_fk" FOREIGN KEY ("qc_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_records" ADD CONSTRAINT "data_records_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_records" ADD CONSTRAINT "data_records_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_records" ADD CONSTRAINT "data_records_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_rule_sets" ADD CONSTRAINT "data_rule_sets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_rule_sets" ADD CONSTRAINT "data_rule_sets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_rule_versions" ADD CONSTRAINT "data_rule_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_rule_versions" ADD CONSTRAINT "data_rule_versions_rule_set_id_data_rule_sets_id_fk" FOREIGN KEY ("rule_set_id") REFERENCES "public"."data_rule_sets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_rule_versions" ADD CONSTRAINT "data_rule_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_screenings" ADD CONSTRAINT "data_screenings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_entries" ADD CONSTRAINT "dnc_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_entries" ADD CONSTRAINT "dnc_entries_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_entries" ADD CONSTRAINT "dnc_entries_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_entries" ADD CONSTRAINT "dnc_entries_import_id_dnc_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."dnc_imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_entries" ADD CONSTRAINT "dnc_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_entries" ADD CONSTRAINT "dnc_entries_deactivation_requested_by_users_id_fk" FOREIGN KEY ("deactivation_requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_entries" ADD CONSTRAINT "dnc_entries_deactivated_by_users_id_fk" FOREIGN KEY ("deactivated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_imports" ADD CONSTRAINT "dnc_imports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_imports" ADD CONSTRAINT "dnc_imports_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_imports" ADD CONSTRAINT "dnc_imports_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_imports" ADD CONSTRAINT "dnc_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression_imports" ADD CONSTRAINT "suppression_imports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression_imports" ADD CONSTRAINT "suppression_imports_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression_imports" ADD CONSTRAINT "suppression_imports_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppression_imports" ADD CONSTRAINT "suppression_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "data_corrections_record_idx" ON "data_corrections" USING btree ("record_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "data_dup_groups_key_uq" ON "data_duplicate_groups" USING btree ("project_id","group_key");--> statement-breakpoint
CREATE INDEX "data_dup_groups_status_idx" ON "data_duplicate_groups" USING btree ("project_id","status","band");--> statement-breakpoint
CREATE INDEX "data_dup_members_record_idx" ON "data_duplicate_members" USING btree ("record_id");--> statement-breakpoint
CREATE UNIQUE INDEX "data_providers_key_uq" ON "data_enrichment_providers" USING btree ("tenant_id","key");--> statement-breakpoint
CREATE INDEX "data_enrich_record_idx" ON "data_enrichment_results" USING btree ("record_id","field","status");--> statement-breakpoint
CREATE INDEX "data_enrich_project_status_idx" ON "data_enrichment_results" USING btree ("project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "data_enrich_candidate_uq" ON "data_enrichment_results" USING btree ("record_id","field","provider_key","candidate_value");--> statement-breakpoint
CREATE INDEX "data_exports_project_idx" ON "data_exports" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "data_provenance_record_idx" ON "data_field_provenance" USING btree ("record_id","field");--> statement-breakpoint
CREATE INDEX "data_imports_project_idx" ON "data_imports" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "data_imports_checksum_uq" ON "data_imports" USING btree ("project_id","file_sha256") WHERE status not in ('failed', 'cancelled');--> statement-breakpoint
CREATE INDEX "data_issues_record_idx" ON "data_issues" USING btree ("record_id");--> statement-breakpoint
CREATE INDEX "data_issues_project_code_idx" ON "data_issues" USING btree ("project_id","code","status");--> statement-breakpoint
CREATE INDEX "data_job_events_job_idx" ON "data_job_events" USING btree ("job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "data_jobs_idem_uq" ON "data_jobs" USING btree ("tenant_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "data_jobs_project_idx" ON "data_jobs" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "data_jobs_status_idx" ON "data_jobs" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "data_mapping_templates_name_uq" ON "data_mapping_templates" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE INDEX "data_profiles_project_idx" ON "data_profiles" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "data_projects_code_uq" ON "data_projects" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE INDEX "data_projects_campaign_idx" ON "data_projects" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "data_qc_record_idx" ON "data_qc_reviews" USING btree ("record_id");--> statement-breakpoint
CREATE UNIQUE INDEX "data_records_row_uq" ON "data_records" USING btree ("import_id","row_no");--> statement-breakpoint
CREATE INDEX "data_records_project_state_idx" ON "data_records" USING btree ("project_id","state");--> statement-breakpoint
CREATE INDEX "data_records_email_idx" ON "data_records" USING btree ("tenant_id","email_norm");--> statement-breakpoint
CREATE INDEX "data_records_domain_idx" ON "data_records" USING btree ("tenant_id","company_domain");--> statement-breakpoint
CREATE INDEX "data_records_linkedin_idx" ON "data_records" USING btree ("tenant_id","linkedin_person");--> statement-breakpoint
CREATE INDEX "data_records_name_idx" ON "data_records" USING btree ("project_id","last_key","first_key");--> statement-breakpoint
CREATE INDEX "data_records_qc_idx" ON "data_records" USING btree ("project_id","qc_status");--> statement-breakpoint
CREATE UNIQUE INDEX "data_rule_sets_name_uq" ON "data_rule_sets" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "data_rule_versions_no_uq" ON "data_rule_versions" USING btree ("rule_set_id","version_no");--> statement-breakpoint
CREATE INDEX "data_screenings_record_idx" ON "data_screenings" USING btree ("record_id");--> statement-breakpoint
CREATE INDEX "data_screenings_lead_idx" ON "data_screenings" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "data_screenings_tenant_time_idx" ON "data_screenings" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "dnc_lookup_idx" ON "dnc_entries" USING btree ("tenant_id","kind","match_key","status");--> statement-breakpoint
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_deactivated_by_users_id_fk" FOREIGN KEY ("deactivated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "suppressions_match_key_idx" ON "suppressions" USING btree ("tenant_id","kind","match_key");