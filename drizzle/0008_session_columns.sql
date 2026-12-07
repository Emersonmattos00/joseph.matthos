/* Reconstrução da migração 0008_session_columns (04/12/2026).
   A entrada existia no meta/_journal.json, mas o arquivo SQL nunca foi
   commitado — em qualquer banco NOVO (deploy fresco, CI, dev local) o
   signup/login quebravam com "column session_version does not exist".
   Em produção as colunas existem por drift manual; os guardas IF NOT
   EXISTS tornam a migração segura nos dois cenários. */

-- users.session_version (invalidação de sessões por versão)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'session_version'
  ) THEN
    ALTER TABLE "users" ADD COLUMN "session_version" integer DEFAULT 0 NOT NULL;
  END IF;
END $$;

--> statement-breakpoint
-- refresh_tokens.session_id (identificação de sessão individual)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'refresh_tokens' AND column_name = 'session_id'
  ) THEN
    ALTER TABLE "refresh_tokens" ADD COLUMN "session_id" uuid;
  END IF;
END $$;

--> statement-breakpoint
-- refresh_tokens.replaced_at (rotação de tokens)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'refresh_tokens' AND column_name = 'replaced_at'
  ) THEN
    ALTER TABLE "refresh_tokens" ADD COLUMN "replaced_at" timestamp with time zone;
  END IF;
END $$;

--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'refresh_tokens_session_idx'
  ) THEN
    CREATE INDEX "refresh_tokens_session_idx" ON "refresh_tokens" USING btree ("session_id");
  END IF;
END $$;
