'use strict';

/* ============================================================
   api/health.js — Diagnóstico do ambiente (GET /api/health) v2
   ------------------------------------------------------------
   DB-01 (04/12/2026 — "ainda não mostra os álbuns"):
   Permitir diagnosticar a causa do "Catálogo temporariamente
   indisponível" direto pelo navegador (https://<domínio>/api/health).

   v2 (07/12/2026 — "deu ruim" / FUNCTION_INVOCATION_FAILED na Vercel):
   Agora o endpoint responde TUDO que é preciso para diagnosticar um
   deploy quebrado sem abrir logs:
     - build        : carimbo da versão no ar (compara com o esperado
                      e confirma que o deploy novo realmente subiu);
     - platform     : Vercel / Render / Node — de onde a resposta veio;
     - database     : DATABASE_URL configurada? o Neon responde SELECT 1?
     - integrations : auth (JWT/CORS), admin (painel), storage (R2),
                      cache (Upstash), payments (Mercado Pago), email
                      (Resend) — apenas BOOLEANS, nunca valores;
     - hints        : ação concreta para cada item crítico ausente.

   Responde SEMPRE JSON e NUNCA expõe segredos (nem trecho de URL
   de banco, chaves ou hashes). Só GET.
   ============================================================ */

const { sendJson } = require('./_lib');
const { checkDatabase, DB_CONFIGURED, DB_CONFIG_ERROR } = require('./_db');
const { runWithGuard } = require('./_runtime-guard');
const { redisConfigured } = require('./_cache');

// CAT-05: carimbo de build — deve subir junto com /api/public (public.js).
// 2026-12-07.2 (3ª rodada): .1 nunca chegou ao ar (produção segue em código
// de 04/12) — .2 confirma DEPLOY NOVO sem ambiguidade com pacotes antigos.
const BUILD = '2026-12-07.2';

function envOk(name, minLength = 1) {
  const value = String(process.env[name] || '').trim();
  return Boolean(value) && value.length >= minLength;
}

function firstEnv(...names) {
  for (const n of names) {
    const v = String(process.env[n] || '').trim();
    if (v) return v;
  }
  return '';
}

function collectIntegrations() {
  const jwtConfigured = envOk('JWT_SECRET', 32);

  const allowedOrigins = String(process.env.ALLOWED_ORIGINS || '')
    .split(',').map((s) => s.trim()).filter(Boolean).length;

  const adminConfigured = Boolean(
    (envOk('ADMIN_USER_ID') || envOk('ADMIN_USER')) &&
    envOk('ADMIN_PASSWORD_HASH') &&
    envOk('ADMIN_SESSION_SECRET', 32)
  );

  // Storage v7: provedor único Cloudflare R2 (envs B2_* não são lidas).
  const storageProvider = firstEnv('R2_ACCOUNT_ID') ? 'r2' : null;
  const pubBucket = firstEnv('R2_PUBLIC_BUCKET', 'STORAGE_PUBLIC_BUCKET');
  const privBucket = firstEnv('R2_PRIVATE_BUCKET', 'STORAGE_PRIVATE_BUCKET');
  const storageConfigured = Boolean(
    storageProvider === 'r2' &&
    firstEnv('R2_ACCESS_KEY_ID', 'STORAGE_ACCESS_KEY_ID') &&
    firstEnv('R2_SECRET_ACCESS_KEY', 'STORAGE_SECRET_ACCESS_KEY') &&
    pubBucket && privBucket &&
    firstEnv('STORAGE_PUBLIC_BASE_URL', 'R2_PUBLIC_BASE_URL')
  );

  const paymentsConfigured = envOk('MP_ACCESS_TOKEN');
  const webhookSecretConfigured = envOk('MP_WEBHOOK_SECRET');
  const emailConfigured = Boolean(
    envOk('RESEND_API_KEY') && envOk('RESEND_FROM_EMAIL')
  );

  return {
    auth: {
      jwtConfigured,
      allowedOrigins,
      // Sem ALLOWED_ORIGINS em produção o CSRF check bloqueia mutações
      // de origens não-same-site (login/cadastro podem falhar).
    },
    admin: { configured: adminConfigured },
    storage: {
      provider: storageProvider,
      configured: storageConfigured,
      bucketsDistinct: Boolean(!pubBucket || !privBucket || pubBucket !== privBucket),
    },
    cache: { upstashConfigured: Boolean(redisConfigured) },
    payments: { mercadopagoConfigured: paymentsConfigured, webhookSecretConfigured },
    email: { resendConfigured: emailConfigured },
  };
}

function collectHints(integrations, dbReachable) {
  const hints = [];
  if (!DB_CONFIGURED) {
    hints.push('DATABASE_URL ausente/inválida — defina a connection string do Neon no painel do provedor (Vercel/Render) e faça redeploy.');
  } else if (!dbReachable) {
    hints.push('DATABASE_URL existe, mas o Neon não respondeu SELECT 1 — verifique se o projeto está ativo e as credenciais válidas.');
  }
  if (!integrations.auth.jwtConfigured) {
    hints.push('JWT_SECRET ausente/curto (<32) — sem ele NINGUÉM consegue entrar (login/cadastro). Gere com 32+ caracteres.');
  }
  if (integrations.auth.allowedOrigins === 0) {
    hints.push('ALLOWED_ORIGINS ausente — defina com a URL pública do site (ex.: https://josephmatthos.com.br).');
  }
  if (!integrations.admin.configured) {
    hints.push('Painel administrativo não configurado — defina ADMIN_USER (ou ADMIN_USER_ID), ADMIN_PASSWORD_HASH (npm run hash-admin) e ADMIN_SESSION_SECRET (32+).');
  }
  if (!integrations.storage.configured) {
    hints.push('Storage Cloudflare R2 incompleto — defina R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_BUCKET, R2_PRIVATE_BUCKET e STORAGE_PUBLIC_BASE_URL.');
  } else if (!integrations.storage.bucketsDistinct) {
    hints.push('R2_PUBLIC_BUCKET e R2_PRIVATE_BUCKET são IGUAIS — o áudio completo nunca pode ficar no bucket público.');
  }
  if (!integrations.cache.upstashConfigured) {
    hints.push('Upstash Redis ausente — defina UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN (rate limiting distribuído; sem ele usa fallback em memória).');
  }
  if (!integrations.payments.mercadopagoConfigured) {
    hints.push('MP_ACCESS_TOKEN ausente — aluguel/assinatura respondem indisponível.');
  }
  if (!integrations.email.resendConfigured) {
    hints.push('Resend ausente — e-mails transacionais não serão enviados (pagamentos seguem funcionando).');
  }
  return hints;
}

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
      + 'Defina-a no painel do provedor (Vercel: Settings → Environment Variables; '
      + 'Render: Environment) e faça redeploy.';
  } else if (!reachable) {
    error = 'DATABASE_UNREACHABLE';
    hint = 'A DATABASE_URL existe, mas o banco não respondeu a SELECT 1. '
      + 'Verifique se o projeto Neon está ativo (não suspenso/apagado), se a '
      + 'senha/credenciais continuam válidas e se há limite de conexões atingido.';
  }

  const integrations = collectIntegrations();

  return sendJson(res, 200, {
    ok: true,
    service: 'joseph-matthos-api',
    build: BUILD,
    time: new Date().toISOString(),
    latencyMs: Date.now() - startedAt,
    platform: {
      vercel: process.env.VERCEL === '1',
      render: Boolean(process.env.RENDER),
      node: process.version,
    },
    database: {
      configured: DB_CONFIGURED,
      reachable,
      error,
      hint
    },
    integrations,
    hints: collectHints(integrations, reachable),
    configError: DB_CONFIG_ERROR || undefined
  });
};

// RG-01: mesma guarda das demais APIs — exceção nunca derruba a função.
module.exports = async (req, res) =>
  runWithGuard('health', req, res, () => __apiHandler(req, res));
