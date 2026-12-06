-- 0010_upload_intents_bucket.sql — auditoria 29/11/2026 (zip 4)
-- Alinha o banco com o código do painel:
-- o drizzle-kit pull contra o Neon revelou upload_intents.bucket text
-- NOT NULL no banco, mas api/admin.js:456 grava a intenção SEM bucket
-- → todo upload do painel falha com 23502 (null value in column "bucket").
-- A coluna fica nullable (o código não grava bucket hoje; nenhum registro
-- existente é alterado) e o índice único em path espelha o do produção.
-- Idempotente: seguro para aplicar em qualquer estado (local ou produção).

ALTER TABLE "upload_intents" ADD COLUMN IF NOT EXISTS "bucket" text;
ALTER TABLE "upload_intents" ALTER COLUMN "bucket" DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "upload_intents_path_idx"
  ON "upload_intents" USING btree ("path");
