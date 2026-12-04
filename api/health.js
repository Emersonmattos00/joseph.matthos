'use strict';

/* ============================================================
   api/health.js — Diagnóstico do ambiente (GET /api/health)
   ------------------------------------------------------------
   DB-01 (04/12/2026 — "ainda não mostra os álbuns"):
   Permitir diagnosticar a causa do "Catálogo temporariamente
   indisponível" direto pelo navegador (https://<domínio>/api/health),
   sem precisar dos Runtime Logs da Vercel.

   Responde SEMPRE JSON e NUNCA expõe a DATABASE_URL (nem trecho):
     - configured: a DATABASE_URL existe e é válida no ambiente?
     - reachable : o banco responde a "SELECT 1" (com timeout)?
     - hint      : ação sugerida quando algo está errado.

   Endpoints/headers: sem cache (o vercel.json já força no-store
   para /api/*). Só GET.
   ============================================================ */

const { sendJson } = require('./_lib');
const { checkDatabase, DB_CONFIGURED, DB_CONFIG_ERROR } = require('./_db');
const { runWithGuard } = require('./_runtime-guard');

const __apiHandler = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  const startedAt = Date.now();

  let dbStatus = { available: false, connected: false };
  if (DB_CONFIGURED) {
    try {
      dbStatus = await checkDatabase(); // tem timeout interno (5s default)
    } catch (err) {
      console.error('[health] checkDatabase falhou:', err.code || err.message);
    }
  }

  const reachable = Boolean(DB_CONFIGURED && dbStatus.connected);

  let error = null;
  let hint = null;
  if (!DB_CONFIGURED) {
    error = 'DATABASE_URL_NOT_CONFIGURED';
    hint = 'A variável DATABASE_URL não está definida (ou é inválida) neste ambiente. '
      + 'Na Vercel: Settings → Environment Variables → adicione DATABASE_URL para '
      + 'Production/Preview/Development e faça redeploy.';
  } else if (!reachable) {
    error = 'DATABASE_UNREACHABLE';
    hint = 'A DATABASE_URL existe, mas o banco não respondeu a SELECT 1. '
      + 'Verifique se o projeto Neon está ativo (não suspenso/apagado), se a '
      + 'senha/credenciais continuam válidas e se há limite de conexões atingido.';
  }

  return sendJson(res, 200, {
    ok: true,
    service: 'joseph-matthos-api',
    time: new Date().toISOString(),
    latencyMs: Date.now() - startedAt,
    database: {
      configured: DB_CONFIGURED,
      reachable,
      error,
      hint
    }
  });
};

// RG-01: mesma guarda das demais APIs — exceção nunca derruba a função.
module.exports = async (req, res) =>
  runWithGuard('health', req, res, () => __apiHandler(req, res));
