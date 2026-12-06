-- 0009_payment_events_indexes.sql — auditoria 29/11/2026
--
-- GAP DE DRIFT detectado pelo diff (drizzle-kit) entre src/schema.js e o
-- último snapshot do journal (0007): os índices
-- payments_events_event_type_idx e payments_events_processed_at_idx
-- estão declarados em src/schema.js (linhas 248-249) mas NÃO são criados
-- por nenhuma migração 0000–0008. Sem eles, consultas de reconciliação
-- do webhook (filtros por event_type / processed_at) fazem seq scan.
--
-- NOT VALID não se aplica a índices; CREATE IF NOT EXISTS é idempotente.
-- Aplicar no Neon junto com 0007 e 0008 (se ainda não aplicados):

CREATE INDEX IF NOT EXISTS "payments_events_event_type_idx"
  ON "payments_events" USING btree ("event_type");

CREATE INDEX IF NOT EXISTS "payments_events_processed_at_idx"
  ON "payments_events" USING btree ("processed_at");

-- NÃO aplicar por via do `drizzle-kit generate` sem revisão: o diff gerado
-- (tmp-drift/0009_cool_cannonball.sql) também propõe DROP+ADD das CHECK
-- constraints (order_items/orders/rental_products) porque a 0007 criou as
-- constraints como NOT VALID por design — esse churn não deve ser aplicado.
