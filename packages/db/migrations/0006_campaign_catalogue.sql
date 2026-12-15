CREATE TABLE "advertiser_end_clients" (
	"tenant_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"end_client_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"note" text,
	"shared_brand_confirmed_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "advertiser_end_clients_client_id_end_client_id_pk" PRIMARY KEY("client_id","end_client_id")
);
--> statement-breakpoint
CREATE TABLE "campaign_types" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"position" integer DEFAULT 100 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"default_qualification_model_id" uuid,
	"workflow" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"field_requirements" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "end_clients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"website" text,
	"root_domain" text,
	"industry" text,
	"headquarters_country" text,
	"linkedin_url" text,
	"description" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "qualification_models" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"framework" text NOT NULL,
	"components" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"position" integer DEFAULT 100 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "campaign_type_id" uuid;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "qualification_model_id" uuid;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "end_client_id" uuid;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "advertiser_contact_name" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "advertiser_contact_email" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "end_client_contact_name" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "end_client_contact_email" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "suppression_global" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "suppression_client" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "suppression_campaign" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "primary_contact_name" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "primary_contact_email" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "primary_contact_phone" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "billing_contact_name" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "billing_contact_phone" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "commercial_terms" text;--> statement-breakpoint
ALTER TABLE "advertiser_end_clients" ADD CONSTRAINT "advertiser_end_clients_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advertiser_end_clients" ADD CONSTRAINT "advertiser_end_clients_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advertiser_end_clients" ADD CONSTRAINT "advertiser_end_clients_end_client_id_end_clients_id_fk" FOREIGN KEY ("end_client_id") REFERENCES "public"."end_clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advertiser_end_clients" ADD CONSTRAINT "advertiser_end_clients_shared_brand_confirmed_by_users_id_fk" FOREIGN KEY ("shared_brand_confirmed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advertiser_end_clients" ADD CONSTRAINT "advertiser_end_clients_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_types" ADD CONSTRAINT "campaign_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_types" ADD CONSTRAINT "campaign_types_default_qualification_model_id_qualification_models_id_fk" FOREIGN KEY ("default_qualification_model_id") REFERENCES "public"."qualification_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_types" ADD CONSTRAINT "campaign_types_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "end_clients" ADD CONSTRAINT "end_clients_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "end_clients" ADD CONSTRAINT "end_clients_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qualification_models" ADD CONSTRAINT "qualification_models_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qualification_models" ADD CONSTRAINT "qualification_models_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "advertiser_end_clients_brand_idx" ON "advertiser_end_clients" USING btree ("end_client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_types_tenant_code_uq" ON "campaign_types" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "end_clients_tenant_code_uq" ON "end_clients" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE INDEX "end_clients_domain_idx" ON "end_clients" USING btree ("tenant_id","root_domain");--> statement-breakpoint
CREATE UNIQUE INDEX "qualification_models_tenant_code_uq" ON "qualification_models" USING btree ("tenant_id","code");--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_campaign_type_id_campaign_types_id_fk" FOREIGN KEY ("campaign_type_id") REFERENCES "public"."campaign_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_qualification_model_id_qualification_models_id_fk" FOREIGN KEY ("qualification_model_id") REFERENCES "public"."qualification_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_end_client_id_end_clients_id_fk" FOREIGN KEY ("end_client_id") REFERENCES "public"."end_clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaigns_end_client_idx" ON "campaigns" USING btree ("end_client_id");--> statement-breakpoint
CREATE INDEX "campaigns_type_idx" ON "campaigns" USING btree ("campaign_type_id");