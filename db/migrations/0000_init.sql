CREATE TYPE "public"."access" AS ENUM('private', 'course', 'everyone');--> statement-breakpoint
CREATE TYPE "public"."activity_kind" AS ENUM('entry_created', 'entry_submitted', 'entry_updated', 'count_entry', 'limit_reached', 'elevated_activity', 'login', 'login_failed', 'new_device', 'password_changed', 'totp_changed', 'announcement_published', 'announcement_reply', 'comment_unpublished', 'role_changed', 'email_confirmed', 'code_issued');--> statement-breakpoint
CREATE TYPE "public"."alert_rule" AS ENUM('limit_reached', 'elevated_activity', 'login_failures', 'new_devices', 'totp_changed', 'sys_admin_recovered');--> statement-breakpoint
CREATE TYPE "public"."announcement_kind" AS ENUM('notice', 'homework');--> statement-breakpoint
CREATE TYPE "public"."announcement_state" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TYPE "public"."audio_mime" AS ENUM('audio/mpeg');--> statement-breakpoint
CREATE TYPE "public"."audio_pending" AS ENUM('add', 'remove');--> statement-breakpoint
CREATE TYPE "public"."class_role" AS ENUM('student', 'ta', 'leader');--> statement-breakpoint
CREATE TYPE "public"."comment_state" AS ENUM('draft', 'submitted');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('running', 'ok', 'failed');--> statement-breakpoint
CREATE TYPE "public"."mfa_state" AS ENUM('not_required', 'pending', 'enrolment_required', 'verified');--> statement-breakpoint
CREATE TYPE "public"."origin" AS ENUM('diary', 'class', 'homework');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('NORMAL_USER', 'TA', 'COURSE_LEADER', 'SYS_ADMIN');--> statement-breakpoint
CREATE TYPE "public"."session_kind" AS ENUM('browser', 'device');--> statement-breakpoint
CREATE TYPE "public"."sign_in_code_kind" AS ENUM('email', 'confirm_email', 'join', 'issued', 'device');--> statement-breakpoint
CREATE TYPE "public"."theme" AS ENUM('light', 'dark', 'system');--> statement-breakpoint
CREATE TYPE "public"."usage_kind" AS ENUM('create', 'submit', 'update', 'comment', 'audio', 'announce', 'reply');--> statement-breakpoint
CREATE TABLE "activity_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"username" text NOT NULL,
	"kind" "activity_kind" NOT NULL,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"username" text NOT NULL,
	"rule" "alert_rule" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_by" uuid,
	"handled_at" timestamp with time zone,
	"emailed_at" timestamp with time zone,
	"email_attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "announcement_reads" (
	"announcement_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "announcement_reads_announcement_id_user_id_pk" PRIMARY KEY("announcement_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "announcement_replies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"announcement_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body_ct" "bytea" NOT NULL,
	"body_nonce" "bytea" NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"edited_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "announcements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"author_id" uuid,
	"class_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body_ct" "bytea" NOT NULL,
	"body_nonce" "bytea" NOT NULL,
	"state" "announcement_state" NOT NULL,
	"published_at" timestamp with time zone,
	"edited_at" timestamp with time zone,
	"pinned" boolean DEFAULT false NOT NULL,
	"kind" "announcement_kind" DEFAULT 'notice' NOT NULL,
	"due_on" date,
	"dek_wrapped" "bytea" NOT NULL,
	"key_version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "announcements_published_has_time" CHECK (("announcements"."state" = 'published') = ("announcements"."published_at" IS NOT NULL)),
	CONSTRAINT "announcements_due_only_homework" CHECK ("announcements"."due_on" IS NULL OR "announcements"."kind" = 'homework')
);
--> statement-breakpoint
CREATE TABLE "captchas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"answer_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "class_invites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"class_id" uuid NOT NULL,
	"created_by" uuid,
	"places" integer NOT NULL,
	"joined" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "class_members" (
	"class_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "class_role" NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"invite_id" uuid,
	"added_by" uuid,
	CONSTRAINT "class_members_class_id_user_id_pk" PRIMARY KEY("class_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "classes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"author_id" uuid,
	"by_owner" boolean DEFAULT false NOT NULL,
	"unpublished_by" uuid,
	"unpublished_at" timestamp with time zone,
	"body_ct" "bytea" NOT NULL,
	"body_nonce" "bytea" NOT NULL,
	"state" "comment_state" NOT NULL,
	"submitted_at" timestamp with time zone,
	"seen_by_owner_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "count_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"daily_count" integer NOT NULL,
	"count_date" date NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"auto" boolean NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "count_entries_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "count_entries_daily_count_range" CHECK ("count_entries"."daily_count" BETWEEN 1 AND 5000)
);
--> statement-breakpoint
CREATE TABLE "count_recitations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"starts_on" date NOT NULL,
	"recitation" text NOT NULL,
	"goal" integer,
	"restart" boolean NOT NULL,
	"set_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "count_recitations_goal_positive" CHECK ("count_recitations"."goal" IS NULL OR "count_recitations"."goal" > 0)
);
--> statement-breakpoint
CREATE TABLE "count_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"auto_submit" boolean DEFAULT false NOT NULL,
	"saved_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"auto_stopped_at" timestamp with time zone,
	CONSTRAINT "count_settings_saved_count_range" CHECK ("count_settings"."saved_count" BETWEEN 0 AND 5000)
);
--> statement-breakpoint
CREATE TABLE "daily_usage" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"kind" "usage_kind" NOT NULL,
	"n" integer NOT NULL,
	CONSTRAINT "daily_usage_user_id_day_kind_pk" PRIMARY KEY("user_id","day","kind")
);
--> statement-breakpoint
CREATE TABLE "document_audio" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"audio_ct" "bytea" NOT NULL,
	"audio_nonce" "bytea" NOT NULL,
	"mime" "audio_mime" NOT NULL,
	"duration_ms" integer NOT NULL,
	"bytes" integer NOT NULL,
	"pending" "audio_pending",
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "document_audio_duration_range" CHECK ("document_audio"."duration_ms" BETWEEN 1 AND 120000)
);
--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"content_ct" "bytea" NOT NULL,
	"content_nonce" "bytea" NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"draft_title" text,
	"practices" text[] DEFAULT '{}' NOT NULL,
	"draft_practices" text[],
	"diary_date" date NOT NULL,
	"content_ct" "bytea",
	"content_nonce" "bytea",
	"draft_ct" "bytea",
	"draft_nonce" "bytea",
	"draft_saved_at" timestamp with time zone,
	"first_submitted_at" timestamp with time zone,
	"last_submitted_at" timestamp with time zone,
	"access" "access" DEFAULT 'private' NOT NULL,
	"access_decided_by" uuid,
	"access_decided_at" timestamp with time zone,
	"unshared_by_leader_at" timestamp with time zone,
	"homework_id" uuid,
	"origin" "origin" DEFAULT 'diary' NOT NULL,
	"class_id" uuid,
	"dek_wrapped" "bytea" NOT NULL,
	"key_version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "documents_content_pair" CHECK (("documents"."content_ct" IS NULL) = ("documents"."content_nonce" IS NULL)),
	CONSTRAINT "documents_draft_pair" CHECK (("documents"."draft_ct" IS NULL) = ("documents"."draft_nonce" IS NULL)),
	CONSTRAINT "documents_submitted_has_content" CHECK (("documents"."first_submitted_at" IS NULL) = ("documents"."content_ct" IS NULL)),
	CONSTRAINT "documents_class_entry_shared" CHECK ("documents"."origin" <> 'class' OR "documents"."first_submitted_at" IS NULL OR "documents"."access" = 'course' OR "documents"."unshared_by_leader_at" IS NOT NULL),
	CONSTRAINT "documents_class_known" CHECK ("documents"."class_id" IS NOT NULL OR ("documents"."origin" <> 'class' AND "documents"."access" = 'private' AND "documents"."unshared_by_leader_at" IS NULL)),
	CONSTRAINT "documents_only_submitted_shared" CHECK ("documents"."access" = 'private' OR "documents"."first_submitted_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "homework_reviews" (
	"document_id" uuid NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "homework_reviews_document_id_reviewer_id_pk" PRIMARY KEY("document_id","reviewer_id")
);
--> statement-breakpoint
CREATE TABLE "homework_unpins" (
	"announcement_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "homework_unpins_announcement_id_user_id_pk" PRIMARY KEY("announcement_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"job" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"status" "job_status" NOT NULL,
	"summary" jsonb,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "read_audit" (
	"id" uuid PRIMARY KEY NOT NULL,
	"leader_id" uuid,
	"leader_username" text NOT NULL,
	"document_id" uuid NOT NULL,
	"read_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id_hash" "bytea" PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "session_kind" NOT NULL,
	"device_label" text NOT NULL,
	"csrf_token" text NOT NULL,
	"mfa" "mfa_state" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sign_in_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" "sign_in_code_kind" NOT NULL,
	"user_id" uuid,
	"address_hash" "bytea" NOT NULL,
	"code_hash" "bytea" NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"issued_by" uuid,
	"used_device" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "throttle_hits" (
	"key_hash" "bytea" PRIMARY KEY NOT NULL,
	"hits" timestamp with time zone[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"email" text,
	"email_verified_at" timestamp with time zone,
	"pending_email" text,
	"phone_lookup" "bytea",
	"role" "role" NOT NULL,
	"is_sys_admin" boolean DEFAULT false NOT NULL,
	"password_hash" text,
	"password_outdated" boolean DEFAULT false NOT NULL,
	"reset_requested_at" timestamp with time zone,
	"reset_pending" boolean DEFAULT false NOT NULL,
	"totp_secret_ct" "bytea",
	"totp_secret_nonce" "bytea",
	"totp_enabled_at" timestamp with time zone,
	"totp_last_step" integer,
	"totp_pending_ct" "bytea",
	"totp_pending_nonce" "bytea",
	"font_size" smallint DEFAULT 18 NOT NULL,
	"theme" "theme" DEFAULT 'system' NOT NULL,
	"palette" text DEFAULT 'paper' NOT NULL,
	"time_zone" text,
	"profile_ct" "bytea" NOT NULL,
	"profile_nonce" "bytea" NOT NULL,
	"profile_dek_wrapped" "bytea" NOT NULL,
	"last_login_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_font_size_check" CHECK ("users"."font_size" IN (16, 18, 20, 22)),
	CONSTRAINT "users_totp_pair_check" CHECK (("users"."totp_secret_ct" IS NULL) = ("users"."totp_secret_nonce" IS NULL)),
	CONSTRAINT "users_totp_pending_pair_check" CHECK (("users"."totp_pending_ct" IS NULL) = ("users"."totp_pending_nonce" IS NULL)),
	CONSTRAINT "users_role_is_class_role" CHECK ("users"."role" <> 'SYS_ADMIN')
);
--> statement-breakpoint
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_reads" ADD CONSTRAINT "announcement_reads_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_reads" ADD CONSTRAINT "announcement_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_replies" ADD CONSTRAINT "announcement_replies_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_replies" ADD CONSTRAINT "announcement_replies_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_class_id_classes_id_fk" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_invites" ADD CONSTRAINT "class_invites_class_id_classes_id_fk" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_invites" ADD CONSTRAINT "class_invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_members" ADD CONSTRAINT "class_members_class_id_classes_id_fk" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_members" ADD CONSTRAINT "class_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_members" ADD CONSTRAINT "class_members_invite_id_class_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."class_invites"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_members" ADD CONSTRAINT "class_members_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_unpublished_by_users_id_fk" FOREIGN KEY ("unpublished_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "count_entries" ADD CONSTRAINT "count_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "count_recitations" ADD CONSTRAINT "count_recitations_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "count_settings" ADD CONSTRAINT "count_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_usage" ADD CONSTRAINT "daily_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_audio" ADD CONSTRAINT "document_audio_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_access_decided_by_users_id_fk" FOREIGN KEY ("access_decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_homework_id_announcements_id_fk" FOREIGN KEY ("homework_id") REFERENCES "public"."announcements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_class_id_classes_id_fk" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework_reviews" ADD CONSTRAINT "homework_reviews_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework_reviews" ADD CONSTRAINT "homework_reviews_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework_unpins" ADD CONSTRAINT "homework_unpins_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homework_unpins" ADD CONSTRAINT "homework_unpins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_audit" ADD CONSTRAINT "read_audit_leader_id_users_id_fk" FOREIGN KEY ("leader_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_audit" ADD CONSTRAINT "read_audit_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sign_in_codes" ADD CONSTRAINT "sign_in_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sign_in_codes" ADD CONSTRAINT "sign_in_codes_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_user_time_idx" ON "activity_events" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "activity_kind_time_idx" ON "activity_events" USING btree ("kind","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "alerts_open_user_rule_key" ON "alerts" USING btree ("user_id","rule") WHERE "alerts"."handled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "alerts_created_idx" ON "alerts" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "announcement_reads_user_idx" ON "announcement_reads" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "announcement_replies_announcement_idx" ON "announcement_replies" USING btree ("announcement_id","created_at");--> statement-breakpoint
CREATE INDEX "announcements_state_pinned_published_idx" ON "announcements" USING btree ("state","pinned","published_at");--> statement-breakpoint
CREATE INDEX "announcements_class_idx" ON "announcements" USING btree ("class_id","published_at");--> statement-breakpoint
CREATE INDEX "announcements_author_idx" ON "announcements" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "announcements_key_version_idx" ON "announcements" USING btree ("key_version");--> statement-breakpoint
CREATE INDEX "captchas_expires_idx" ON "captchas" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "class_invites_open_key" ON "class_invites" USING btree ("class_id") WHERE "class_invites"."closed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "class_members_user_idx" ON "class_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "classes_name_lower_key" ON "classes" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "comments_doc_reader_key" ON "comments" USING btree ("document_id","author_id") WHERE NOT "comments"."by_owner";--> statement-breakpoint
CREATE INDEX "comments_document_idx" ON "comments" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "count_entries_user_date_idx" ON "count_entries" USING btree ("user_id","count_date","seq");--> statement-breakpoint
CREATE INDEX "count_entries_date_idx" ON "count_entries" USING btree ("count_date");--> statement-breakpoint
CREATE UNIQUE INDEX "count_entries_one_auto_key" ON "count_entries" USING btree ("user_id","count_date") WHERE "count_entries"."auto";--> statement-breakpoint
CREATE UNIQUE INDEX "count_recitations_starts_on_key" ON "count_recitations" USING btree ("starts_on");--> statement-breakpoint
CREATE INDEX "document_audio_document_idx" ON "document_audio" USING btree ("document_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_doc_no_key" ON "document_versions" USING btree ("document_id","version_no");--> statement-breakpoint
CREATE INDEX "documents_owner_date_idx" ON "documents" USING btree ("owner_id","diary_date");--> statement-breakpoint
CREATE INDEX "documents_submitted_date_idx" ON "documents" USING btree ("diary_date") WHERE "documents"."first_submitted_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documents_access_idx" ON "documents" USING btree ("access");--> statement-breakpoint
CREATE INDEX "documents_key_version_idx" ON "documents" USING btree ("key_version");--> statement-breakpoint
CREATE INDEX "documents_class_idx" ON "documents" USING btree ("class_id","first_submitted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_owner_day_diary_key" ON "documents" USING btree ("owner_id","diary_date") WHERE "documents"."origin" = 'diary';--> statement-breakpoint
CREATE UNIQUE INDEX "documents_owner_day_class_key" ON "documents" USING btree ("owner_id","class_id","diary_date") WHERE "documents"."origin" = 'class';--> statement-breakpoint
CREATE UNIQUE INDEX "documents_owner_day_shared_key" ON "documents" USING btree ("owner_id","class_id","diary_date") WHERE "documents"."origin" <> 'homework' AND ("documents"."access" = 'course' OR "documents"."unshared_by_leader_at" IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX "documents_owner_homework_key" ON "documents" USING btree ("owner_id","homework_id") WHERE "documents"."homework_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "job_runs_job_time_idx" ON "job_runs" USING btree ("job","started_at");--> statement-breakpoint
CREATE INDEX "read_audit_document_idx" ON "read_audit" USING btree ("document_id","read_at");--> statement-breakpoint
CREATE INDEX "read_audit_read_at_idx" ON "read_audit" USING btree ("read_at");--> statement-breakpoint
CREATE INDEX "read_audit_leader_document_idx" ON "read_audit" USING btree ("leader_id","document_id","read_at");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "sign_in_codes_expires_idx" ON "sign_in_codes" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "sign_in_codes_issued_idx" ON "sign_in_codes" USING btree ("user_id") WHERE "sign_in_codes"."kind" = 'issued';--> statement-breakpoint
CREATE INDEX "throttle_hits_expires_idx" ON "throttle_hits" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_lower_key" ON "users" USING btree (lower("username"));--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_key" ON "users" USING btree (lower("email")) WHERE "users"."email" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "users_phone_lookup_key" ON "users" USING btree ("phone_lookup");--> statement-breakpoint
CREATE INDEX "users_role_idx" ON "users" USING btree ("role");--> statement-breakpoint
-- Rows the app needs from the start. drizzle-kit doesn't generate these: keep them if this file is regenerated.
-- The Everyone group: the ID is fixed in the code (EVERYONE_CLASS_ID in shared/src/classes.ts), and the app can't create it.
INSERT INTO "classes" ("id", "name") VALUES ('00000000-0000-4000-8000-000000000001', 'Everyone');--> statement-breakpoint
-- A first class. While it is the only one, new leaders and TAs go into it. A SYS_ADMIN can rename it.
INSERT INTO "classes" ("id", "name") VALUES (gen_random_uuid(), 'Class');--> statement-breakpoint
-- The first recitation, from a date before any count, so every date has one. The app can only change it from here, not
-- create it. Unused while RECITATION_ENABLED is false.
INSERT INTO "count_recitations" ("id", "starts_on", "recitation", "goal", "restart", "set_by", "created_at", "updated_at")
VALUES (gen_random_uuid(), '2000-01-01', 'great_compassion_mantra', 10000000, true, NULL, now(), now());
