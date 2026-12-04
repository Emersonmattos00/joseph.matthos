'use strict';

/* ============================================================
   api/_db.js — Conexão Neon PostgreSQL + Drizzle ORM (v4)
   ------------------------------------------------------------
   - Driver: neon-serverless (WebSocket) para transações reais
   - checkDatabase testa o pool (não o HTTP) com timeout externo
   - Listener de erro no pool
   - closeDatabase idempotente (NÃO registra sinais aqui;
     o ponto de entrada da aplicação deve chamar closeDatabase
     em SIGTERM/SIGINT se rodar em processo persistente)
   - REGRA ARQUITETURAL:
       db    → CRUD, Drizzle, transações, pg_advisory_xact_lock
       sql   → consultas independentes (neon HTTP); NUNCA dentro
               de db.transaction()
       pool  → diagnóstico e operações específicas do driver
   ============================================================ */

const { Pool, neonConfig, neon } = require('@neondatabase/serverless');
const { drizzle } = require('drizzle-orm/neon-serverless');
const ws = require('ws');

const {
  eq, and, or, asc, desc,
  sql: drizzleSql, inArray,
  gt, gte, lt, lte, ne,
  isNull, isNotNull, count
} = require('drizzle-orm');

const schema = require('../src/schema.js');

// WebSocket para Node.js
neonConfig.webSocketConstructor = ws;

// ─── Helpers de configuração ────────────────────────────────
function positiveIntegerFromEnv(name, fallback, max = Number.MAX_SAFE_INTEGER) {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === '') return fallback;

  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`[DATABASE] ${name} deve ser um inteiro entre 1 e ${max}.`);
  }
  return value;
}

// ─── Validação da configuração ───────────────────────────────
function getDatabaseUrl() {
  const value = process.env.DATABASE_URL?.trim();
  if (!value || typeof value !== 'string') {
    throw new Error('[DATABASE] DATABASE_URL não foi configurada.');
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('[DATABASE] DATABASE_URL possui formato inválido.');
  }

  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('[DATABASE] Protocolo de conexão PostgreSQL inválido.');
  }
  if (!parsed.hostname) {
    throw new Error('[DATABASE] Host do PostgreSQL não informado.');
  }

  return value;
}

// ─── Inicialização (tolerante a configuração ausente) ────────
// DB-01 (04/12/2026 — "ainda não mostra os álbuns"): antes, getDatabaseUrl()
// rodava no LOAD do módulo e qualquer problema de configuração (DATABASE_URL
// ausente no ambiente Production da Vercel, valor inválido etc.) derrubava a
// função serverless com FUNCTION_INVOCATION_FAILED — a Vercel respondia uma
// página HTML de erro, o fetch do site falhava e o visitante via apenas
// "Catálogo temporariamente indisponível", sem diagnóstico possível.
// Agora o módulo carrega SEMPRE; configuração ausente vira estado consultável
// (DB_CONFIGURED / DB_CONFIG_ERROR), as APIs respondem JSON claro (503) e o
// endpoint /api/health permite diagnosticar pelo navegador.
let databaseUrl = null;
let dbConfigError = null;
try {
  databaseUrl = getDatabaseUrl();
} catch (err) {
  dbConfigError = err;
}

const DB_CONFIGURED = !dbConfigError;
const DB_CONFIG_ERROR = dbConfigError
  ? String(dbConfigError.message || 'DATABASE_URL ausente ou inválida.')
  : null;

// Stub de consulta: função lançável (api/* chamam sql`...` como tagged template).
const notConfiguredQuery = () => {
  throw Object.assign(
    new Error(`[DATABASE] ${DB_CONFIG_ERROR || 'DATABASE_URL não configurada — consultas indisponíveis.'}`),
    { code: 'DATABASE_NOT_CONFIGURED' }
  );
};

const sqlNeon = DB_CONFIGURED ? neon(databaseUrl) : notConfiguredQuery;

let pool = null;
let db = null;
let POOL_MAX = 5;

if (DB_CONFIGURED) {
  // Contrato operacional: POOL_MAX × nº de instâncias simultâneas ≤ limite do plano Neon.
  // Documentar e monitorar. Default conservador (5) para serverless.
  // Variáveis numéricas inválidas NÃO derrubam mais o módulo (caem no default).
  try {
    POOL_MAX = positiveIntegerFromEnv('DATABASE_POOL_MAX', 5, 20);
  } catch { POOL_MAX = 5; }

  let connectionTimeoutMs = 10_000;
  let idleTimeoutMs = 30_000;
  try {
    connectionTimeoutMs = positiveIntegerFromEnv('DATABASE_CONNECTION_TIMEOUT_MS', 10_000, 120_000);
  } catch { connectionTimeoutMs = 10_000; }
  try {
    idleTimeoutMs = positiveIntegerFromEnv('DATABASE_IDLE_TIMEOUT_MS', 30_000, 600_000);
  } catch { idleTimeoutMs = 30_000; }

  pool = new Pool({
    connectionString: databaseUrl,
    max: POOL_MAX,
    connectionTimeoutMillis: connectionTimeoutMs,
    idleTimeoutMillis: idleTimeoutMs,
  });

  pool.on('error', (error) => {
    console.error('[DATABASE] Erro no pool:', error.code || 'POOL_ERROR');
  });

  db = drizzle({ client: pool, schema });
} else {
  // Stub de degradação: qualquer consulta lança erro CLARO e CAPTURÁVEL
  // (code DATABASE_NOT_CONFIGURED) — os handlers já respondem JSON 503.
  const notConfigured = () => {
    throw Object.assign(
      new Error(`[DATABASE] ${DB_CONFIG_ERROR || 'DATABASE_URL não configurada — consultas indisponíveis.'}`),
      { code: 'DATABASE_NOT_CONFIGURED' }
    );
  };
  db = new Proxy({}, { get: () => notConfigured });
  pool = { query: notConfigured, end: async () => {}, on: () => {} };
}

// ─── Diagnóstico ─────────────────────────────────────────────
// O timeout externo libera a função. O query_timeout tenta encerrar a
// consulta no driver; em @neondatabase/serverless ele pode não ser honrado
// pela versão instalada — o timeout externo continua garantindo o retorno.
// DB-01: valor inválido da variável não derruba o módulo (cai no default).
let CHECK_DB_TIMEOUT_MS = 5_000;
try {
  CHECK_DB_TIMEOUT_MS = positiveIntegerFromEnv('DATABASE_CHECK_TIMEOUT_MS', 5_000, 60_000);
} catch { CHECK_DB_TIMEOUT_MS = 5_000; }

async function checkDatabase() {
  // DB-01: sem configuração, responde diagnóstico claro sem tocar no pool.
  if (!DB_CONFIGURED) {
    return { available: false, connected: false, configured: false };
  }

  let timer = null;
  try {
    const queryPromise = pool.query({
      text: 'SELECT 1 AS connected',
      query_timeout: CHECK_DB_TIMEOUT_MS,
    });

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            Object.assign(new Error('DB_CHECK_TIMEOUT'), { code: 'DB_CHECK_TIMEOUT' })
          ),
        CHECK_DB_TIMEOUT_MS
      );
    });

    const result = await Promise.race([queryPromise, timeoutPromise]);
    const connected = Number(result?.rows?.[0]?.connected) === 1;
    return { available: connected, connected };
  } catch (error) {
    console.error('[DATABASE] Falha na verificação:', error.code || 'DATABASE_ERROR');
    return { available: false, connected: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ─── Encerramento controlado (idempotente) ─────────────────
// NÃO registramos process.on aqui: quem importa este módulo decide quando
// encerrar. Em ambiente serverless, não dependa de sinal. Em processo
// persistente, o ponto de entrada deve chamar closeDatabase() em
// SIGTERM/SIGINT com timeout de segurança.
let closePromise = null;

function closeDatabase() {
  if (!closePromise) {
    closePromise = pool.end().catch((error) => {
      console.error('[DATABASE] Erro ao encerrar pool:', error.code || 'POOL_CLOSE_ERROR');
      throw error;
    });
  }
  return closePromise;
}

// ─── Exportações ─────────────────────────────────────────────
module.exports = {
  db,
  sql: sqlNeon,          // ⚠️ HTTP: NÃO participa de db.transaction()
  sqlNeon,               // alias mantido (compat com chamadas antigas)
  drizzleSql,
  schema,
  DB_CONFIGURED,         // DB-01: true = DATABASE_URL válida presente
  DB_CONFIG_ERROR,       // DB-01: mensagem do erro de configuração (ou null)
  eq, and, or, asc, desc, inArray,
  gt, gte, lt, lte, ne,
  isNull, isNotNull, count,
  checkDatabase,
  closeDatabase,
};
