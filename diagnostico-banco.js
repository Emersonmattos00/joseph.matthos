#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════
   diagnostico-banco.js — auditoria 29/11/2026 (joseph matthos)
   ───────────────────────────────────────────────────────────────────
   Diz EXATAMENTE por que músicas/dados não carregam. Verifica, nesta
   ordem: variável DATABASE_URL → conexão → estrutura do banco (tabelas,
   colunas das migrações 0007/0008/0010, view) → dados (álbuns, faixas,
   planos) → saúde do src/schema.js local.

   Como rodar (na raiz do projeto, onde fica src/ e drizzle/):
     node diagnostico-banco.js
     DATABASE_URL="postgresql://..." node diagnostico-banco.js

   Usa apenas @neondatabase/serverless, que já é dependência do projeto.
   Nada é escrito no banco — o script é 100% somente leitura.
   ═══════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs');
const path = require('path');

// ── 0. Carrega .env.local / .env (se dotenv existir) ─────────────────
function loadEnv() {
  for (const f of ['.env.local', '.env']) {
    const p = path.join(process.cwd(), f);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
    console.log(`ℹ️  variáveis carregadas de ${f}`);
    return;
  }
}
loadEnv();

let Pool = null;
try { Pool = require('@neondatabase/serverless').Pool; }
catch {
  try { Pool = require(path.join(process.cwd(), 'node_modules', '@neondatabase', 'serverless')).Pool; }
  catch { console.error('❌ @neondatabase/serverless não encontrado — rode dentro da raiz do projeto (npm install).'); process.exit(2); }
}

const ok = [], bad = [], warn = [];
const mark = (list, icon, msg) => { list.push(msg); console.log(`${icon}  ${msg}`); };

// ── 1. ENV ────────────────────────────────────────────────────────────
console.log('\n═══ 1. VARIÁVEL DE AMBIENTE ═══');
const raw = process.env.DATABASE_URL?.trim();
if (!raw) {
  mark(bad, '❌', 'DATABASE_URL NÃO CONFIGURADA — o app não consegue nem inicializar a camada de banco.');
  console.log('   → Local: crie .env.local na raiz com DATABASE_URL=postgresql://usuario:senha@host.neon.tech/banco?sslmode=require');
  console.log('   → Vercel: Project Settings → Environment Variables → DATABASE_URL (todos os ambientes) → Redeploy.');
} else {
  let u = null;
  try { u = new URL(raw); } catch {}
  if (!u || !['postgres:', 'postgresql:'].includes(u.protocol) || !u.hostname) {
    mark(bad, '❌', `DATABASE_URL inválida (protocolo/host). Formato esperado: postgresql://usuario:senha@host/db?sslmode=require`);
  } else {
    mark(ok, '✅', `DATABASE_URL OK → host=${u.hostname} banco=${u.pathname.replace('/', '') || '(vazio!)'}`);
    if (!u.pathname || u.pathname === '/') mark(bad, '❌', 'Nome do banco ausente na URL.');
    if (!raw.includes('sslmode') && !u.hostname.includes('localhost') && !u.hostname.includes('127.0.0.1')) {
      mark(warn, '⚠️', 'URL sem sslmode=require — Neon exige TLS; considere acrescentar ?sslmode=require');
    }
  }
}

// ── 2. CONEXÃO ────────────────────────────────────────────────────────
async function main() {
let sql = null;
console.log('\n═══ 2. CONEXÃO ═══');
async function withTimeout(p, ms, label) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms}ms em ${label}`)), ms))]);
}
if (raw && bad.length === 0) {
  const pool = new Pool({ connectionString: raw, max: 1, connectionTimeoutMs: 10000 });
  try {
    await withTimeout(pool.query('SELECT 1 AS ping'), 12000, 'SELECT 1');
    mark(ok, '✅', 'Conexão estabelecida (SELECT 1 OK).');
    sql = pool;
  } catch (e) {
    const m = `${e.message} ${e.cause ? e.cause.message : ''}`;
    mark(bad, '❌', `Falha na conexão: ${e.message}${e.cause ? ` (causa: ${e.cause.message})` : ''}`);
    if (/password authentication failed|28P01/i.test(m)) console.log('   → Senha do papel incorreta. Copie a connection string completa do painel Neon.');
    if (/ENOTFOUND|getaddrinfo|ECONNREFUSED|timeout/i.test(m)) console.log('   → Host inalcançável: URL errada, banco pausado (Neon scale-to-zero acorda no 1º acesso) ou rede bloqueando 5432/443.');
    if (/SSL|ssl/i.test(m)) console.log('   → Exige TLS: acrescente ?sslmode=require na URL.');
  }
} else {
  console.log('⏭  conexão pulada (sem DATABASE_URL válida)');
}

async function q(text) { const r = await withTimeout(sql.query(text), 12000, text.slice(0, 40)); return r.rows; }

// ── 3. ESTRUTURA (migrações) ─────────────────────────────────────────
const missingMigrations = [];
if (sql) {
  console.log('\n═══ 3. ESTRUTURA DO BANCO (migrações) ═══');
  const tables = await q(`SELECT table_name FROM information_schema.tables WHERE table_schema='public'`);
  const cols = await q(`SELECT table_name, column_name, is_nullable FROM information_schema.columns WHERE table_schema='public'`);
  const views = await q(`SELECT table_name FROM information_schema.views WHERE table_schema='public'`);
  const has = (t) => tables.some(r => r.table_name === t);
  const col = (t, c) => cols.some(r => r.table_name === t && r.column_name === c);
  const tableList = tables.map(r => r.table_name);

  // 0000 — base
  const base = ['albums', 'artists', 'tracks', 'users', 'refresh_tokens', 'plans', 'rental_products', 'payment_events', 'payments_events', 'playback_events', 'upload_intents', 'orders', 'subscriptions', 'rentals'];
  const faltandoBase = base.filter(t => !has(t));
  if (tableList.length === 0) {
    mark(bad, '❌', 'O banco está VAZIO (0 tabelas) — as migrações nunca foram aplicadas.');
    missingMigrations.push('0000..0006 (schema base)');
  } else if (faltandoBase.length) {
    mark(bad, '❌', `Tabelas da base ausentes: ${faltandoBase.join(', ')} — aplique 0000..0006.`);
    missingMigrations.push('0000..0006 (schema base)');
  } else {
    mark(ok, '✅', 'Schema base presente (0000–0006): 13 tabelas obrigatórias.');
  }

  // 0003 — view effective_plan
  if (views.some(r => r.table_name === 'effective_plan')) mark(ok, '✅', 'View effective_plan presente (0003).');
  else { mark(warn, '⚠️', 'View effective_plan AUSENTE (0003) — recomendação de plano pode falhar.'); missingMigrations.push('0003 (view)'); }

  // 0007 — linkage de pagamento + lease de webhook
  const m7 = [['subscriptions', 'order_id'], ['rentals', 'order_id'], ['payments_events', 'processing_at']];
  const f7 = m7.filter(([t, c]) => !col(t, c));
  if (!f7.length) mark(ok, '✅', 'Migração 0007 (order_id em subscriptions/rentals + processing_at em payments_events).');
  else { mark(bad, '❌', `Migração 0007 INCOMPLETA — colunas ausentes: ${f7.map(([t, c]) => `${t}.${c}`).join(', ')}`); missingMigrations.push('0007'); }

  // 0008 — sessões versionadas (LOGIN depende disso!)
  const m8 = [['users', 'session_version'], ['refresh_tokens', 'session_id'], ['refresh_tokens', 'replaced_at']];
  const f8 = m8.filter(([t, c]) => !col(t, c));
  if (!f8.length) mark(ok, '✅', 'Migração 0008 (session_version, session_id, replaced_at).');
  else { mark(bad, '❌', `Migração 0008 INCOMPLETA — ${f8.map(([t, c]) => `${t}.${c}`).join(', ')} — login/sessão quebram com 42703`); missingMigrations.push('0008'); }

  // 0010 — bucket nullable
  const b = cols.find(r => r.table_name === 'upload_intents' && r.column_name === 'bucket');
  if (!b) { mark(warn, '⚠️', 'upload_intents.bucket não existe (0010) — o painel insere sem bucket; aplique 0010.'); missingMigrations.push('0010'); }
  else if (b.is_nullable === 'NO') { mark(bad, '❌', 'upload_intents.bucket é NOT NULL (0010 não aplicada) — uploads do painel falham com 23502.'); missingMigrations.push('0010'); }
  else mark(ok, '✅', 'upload_intents.bucket nullable (0010 OK) — uploads do painel funcionam.');

  // ── 4. DADOS ────────────────────────────────────────────────────────
  console.log('\n═══ 4. DADOS ═══');
  if (has('albums')) {
    const d = (await q(`SELECT
      (SELECT COUNT(*)::int FROM albums) AS albuns,
      (SELECT COUNT(*)::int FROM albums WHERE published) AS publicados,
      (SELECT COUNT(*)::int FROM tracks) AS faixas,
      (SELECT COUNT(*)::int FROM tracks WHERE published) AS faixas_pub,
      (SELECT COUNT(*)::int FROM users) AS usuarios,
      (SELECT COUNT(*)::int FROM plans) AS planos,
      (SELECT COUNT(*)::int FROM rental_products) AS alugueis_prod,
      (SELECT COUNT(*)::int FROM tracks WHERE full_path IS NULL AND stream_key IS NULL) AS faixas_sem_audio`))[0];
    mark(ok, 'ℹ️', `Álbuns: ${d.albuns} (${d.publicados} publicados) | Faixas: ${d.faixas} (${d.faixas_pub} publicadas) | Usuários: ${d.usuarios} | Planos: ${d.planos} | Produtos de aluguel: ${d.alugueis_prod}`);
    if (d.albuns === 0) mark(bad, '❌', 'Catálogo VAZIO: 0 álbuns no banco — publique/importe conteúdo no painel.');
    else if (d.publicados === 0) mark(bad, '❌', 'Todos os álbuns com published=false → o site mostra 0 álbuns (por design).');
    else mark(ok, '✅', `Catálogo publicável: ${d.publicados} álbum(ns) visíveis no site.`);
    if (d.faixas_sem_audio > 0) mark(warn, '⚠️', `${d.faixas_sem_audio} faixa(s) SEM stream_key e SEM full_path (sem áudio associado).`);
    if (d.planos === 0) mark(warn, '⚠️', 'Nenhum plano cadastrado (assinatura não configurável).');
  }
}

// ── 5. SAÚDE DO src/schema.js LOCAL ──────────────────────────────────
console.log('\n═══ 5. src/schema.js LOCAL (causa do ReferenceError de produção) ═══');
const schemaPath = path.join(process.cwd(), 'src', 'schema.js');
if (!fs.existsSync(schemaPath)) {
  mark(bad, '❌', 'src/schema.js não encontrado — rode este script na RAIZ do projeto.');
} else {
  const s = fs.readFileSync(schemaPath, 'utf8');
  const code = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, ''); // ignora comentários
  if (/unknown\(/.test(code)) {
    mark(bad, '❌', 'src/schema.js contém unknown(...) — versão regenerada pelo drizzle-kit que quebra TODA a pasta api/ ("ReferenceError: unknown is not defined"). Substitua por schema.final.js.');
  } else if (/^\s*import\s/m.test(code) && !/module\.exports/.test(code)) {
    mark(bad, '❌', 'src/schema.js está em sintaxe ESM (import/export) num projeto CommonJS. Substitua por schema.final.js.');
  } else if (!/module\.exports/.test(s)) {
    mark(bad, '❌', 'src/schema.js não exporta nada (module.exports ausente) — as APIs carregam vazio.');
  } else {
    mark(ok, '✅', 'src/schema.js em CommonJS sem unknown() — a causa do ReferenceError está corrigida aqui.');
  }
}

// ── 6. PLANO DE AÇÃO ─────────────────────────────────────────────────
console.log('\n═══ 6. PLANO DE AÇÃO ═══');
let plano = 0;
if (bad.some(m => m.includes('DATABASE_URL NÃO CONFIGURADA'))) { console.log(' 1. Configure DATABASE_URL (.env.local local / Environment Variables na Vercel) e reinicie/redeploy.'); plano++; }
if (bad.some(m => m.includes('unknown('))) { console.log(' 2. Substitua src/schema.js pelo schema.final.js (auditoria 29/11) — sem isso NENHUMA API carrega.'); plano++; }
if (missingMigrations.length && sql) {
  console.log(` ${++plano}. Aplique ao banco, nesta ordem: ${missingMigrations.join(' → ')} — arquivos em drizzle/ (ex.: "psql $DATABASE_URL -f drizzle/0008_session_columns.sql").`);
}
if (bad.some(m => m.includes('published=false'))) { console.log(` ${++plano}. Publique os álbuns (painel → publicar) para o catálogo aparecer no site.`); }
if (bad.length === 0 && missingMigrations.length === 0) console.log(' Nada crítico encontrado ✅ — se o site ainda não mostra dados, confira o deploy (build mais recente) e os envs de R2/CDN.');
console.log(`\nResultado: ${ok.length} verificação(ões) ok, ${warn.length} aviso(s), ${bad.length} problema(s) crítico(s).`);
process.exit(bad.length ? 1 : 0);
}

main().catch(e => { console.error('❌ erro inesperado:', e.message); process.exit(2); });
