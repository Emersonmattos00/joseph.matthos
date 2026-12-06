-- 0008_session_columns.sql — auditoria 28/11/2026
-- O código (api/auth.js, api/_lib.js getAuthUser, admin.js anonimização)
-- exige users.session_version, refresh_tokens.session_id e
-- refresh_tokens.replaced_at — colunas presentes em src/schema.js mas
-- AUSENTES de todas as migrações até 0007. Deploy limpo pelo journal
-- quebrava signup/login/refresh (42703). Idempotente (IF NOT EXISTS).
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "session_version" integer DEFAULT 0 NOT NULL;

ALTER TABLE "refresh_tokens" ADD COLUMN IF NOT EXISTS "session_id" uuid;
ALTER TABLE "refresh_tokens" ADD COLUMN IF NOT EXISTS "replaced_at" timestamp with time zone;

CREATE INDEX IF NOT EXISTS "refresh_tokens_session_idx" ON "refresh_tokens" USING btree ("session_id");
