'use strict';

/* ============================================================
   api/_boot-check.js — Matriz de variáveis de ambiente no boot
   ------------------------------------------------------------
   ENV-01 (auditoria 06/12/2026): antes, variáveis ausentes só
   apareciam como erro genérico no primeiro endpoint que as
   usasse (503 sem contexto). Agora o servidor imprime, na
   inicialização, um relatório completo da configuração:
     - CRITICAL  : sem ela a área correspondente não funciona
     - OPTIONAL  : recurso degrada com aviso, sem quebrar o site
   Filosofia DB-01 preservada: a ausência NUNCA derruba o boot —
   o servidor sobe, o site funciona e o /api/health responde.
   Em produção, itens CRITICAL ausentes são marcados com [PROD].
   ============================================================ */

const IS_PROD = process.env.NODE_ENV === 'production';

function firstEnv(...names) {
  for (const n of names) {
    const v = String(process.env[n] || '').trim();
    if (v) return v;
  }
  return '';
}

function detectStorageProvider() {
  // v7: provedor único Cloudflare R2 — envs B2_* não são mais lidas.
  return firstEnv('R2_ACCOUNT_ID') ? 'r2' : null;
}

const DB_POOL_VARS = [
  ['DATABASE_POOL_MAX', '1–20'],
  ['DATABASE_CONNECTION_TIMEOUT_MS', '1–120000'],
  ['DATABASE_IDLE_TIMEOUT_MS', '1–600000'],
  ['DATABASE_CHECK_TIMEOUT_MS', '1–60000'],
];

function runBootCheck() {
  const critical = [];
  const optional = [];
  const ok = [];

  const check = (names, label, opts = {}) => {
    const value = firstEnv(...(Array.isArray(names) ? names : [names]));
    const present = Boolean(value);
    if (!present) {
      (opts.optional ? optional : critical).push({ label, hint: opts.hint || '' });
    } else if (opts.minLength && value.length < opts.minLength) {
      critical.push({ label: `${label} (muito curto)`, hint: `deve ter ao menos ${opts.minLength} caracteres` });
    } else {
      ok.push(label);
    }
    return value;
  };

  // ── Aplicação ──
  check('APP_URL', 'APP_URL (callbacks MP / e-mails)', {
    hint: 'ex.: https://josephmatthos.com.br',
    optional: !IS_PROD
  });

  // ── Banco (Neon) ──
  check('DATABASE_URL', 'DATABASE_URL (Neon PostgreSQL)', {
    hint: 'ex.: postgresql://user:pass@ep-xxx-pooler.../neondb?sslmode=require',
    optional: !IS_PROD
  });
  for (const [name, range] of DB_POOL_VARS) {
    const v = firstEnv(name);
    if (v) {
      const n = Number(v);
      const [min, max] = range.split('–').map(Number);
      if (!Number.isSafeInteger(n) || n < min || n > max) {
        critical.push({ label: `${name} (valor inválido)`, hint: `faixa aceita: ${range} — o código usará o default` });
      } else {
        ok.push(name);
      }
    }
  }

  // ── Autenticação ──
  check('JWT_SECRET', 'JWT_SECRET (sessões de usuário)', { minLength: 32 });
  check('ALLOWED_ORIGINS', 'ALLOWED_ORIGINS (CORS)', { optional: !IS_PROD });

  // ── Painel administrativo ──
  check('ADMIN_USER', 'ADMIN_USER (login do painel)', { optional: !IS_PROD });
  check('ADMIN_PASSWORD_HASH', 'ADMIN_PASSWORD_HASH (npm run hash-admin)', { optional: !IS_PROD });
  check('ADMIN_SESSION_SECRET', 'ADMIN_SESSION_SECRET', { minLength: 32, optional: !IS_PROD });

  // ── Armazenamento (Cloudflare R2 — provedor único, v7) ──
  const provider = detectStorageProvider();
  if (!provider) {
    critical.push({
      label: 'Storage não configurado',
      hint: 'defina R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_BUCKET, R2_PRIVATE_BUCKET e STORAGE_PUBLIC_BASE_URL (Cloudflare R2)'
    });
  } else {
    ok.push('Storage: provedor Cloudflare R2');
    check('R2_ACCOUNT_ID', 'R2_ACCOUNT_ID');
    check(['R2_ACCESS_KEY_ID', 'STORAGE_ACCESS_KEY_ID'], 'R2_ACCESS_KEY_ID');
    check(['R2_SECRET_ACCESS_KEY', 'STORAGE_SECRET_ACCESS_KEY'], 'R2_SECRET_ACCESS_KEY');
    check(['R2_PUBLIC_BUCKET', 'STORAGE_PUBLIC_BUCKET'], 'R2_PUBLIC_BUCKET (capas/prévias)');
    check(['R2_PRIVATE_BUCKET', 'STORAGE_PRIVATE_BUCKET'], 'R2_PRIVATE_BUCKET (áudio completo)');
    check(['STORAGE_PUBLIC_BASE_URL', 'R2_PUBLIC_BASE_URL'], 'STORAGE_PUBLIC_BASE_URL (entrega pública/Cloudflare)', {
      hint: 'ex.: https://cdn.josephmatthos.com.br'
    });
    const pub = firstEnv('R2_PUBLIC_BUCKET', 'STORAGE_PUBLIC_BUCKET');
    const priv = firstEnv('R2_PRIVATE_BUCKET', 'STORAGE_PRIVATE_BUCKET');
    if (pub && priv && pub === priv) {
      critical.push({ label: 'R2_PUBLIC_BUCKET == R2_PRIVATE_BUCKET', hint: 'os buckets público e privado devem ser diferentes (o áudio completo nunca pode ser público)' });
    }
  }

  // ── Upstash Redis (par: URL + token) ──
  const upUrl = firstEnv('UPSTASH_REDIS_REST_URL', 'KV_REST_API_URL');
  const upToken = firstEnv('UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_TOKEN');
  if (upUrl && upToken) {
    ok.push('Upstash Redis');
  } else if (upUrl || upToken) {
    critical.push({ label: 'Upstash incompleto', hint: 'defina UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN juntos' });
  } else {
    optional.push({ label: 'Upstash Redis ausente', hint: 'rate limiting usa o fallback em memória (não recomendado em produção com múltiplas instâncias)' });
  }

  // ── Mercado Pago ──
  check('MP_ACCESS_TOKEN', 'MP_ACCESS_TOKEN (pagamentos)', {
    optional: !IS_PROD,
    hint: 'sem token, aluguel/assinatura respondem indisponível'
  });
  check('MP_WEBHOOK_SECRET', 'MP_WEBHOOK_SECRET (validação de webhook)', { optional: !IS_PROD });

  // ── Resend (par: chave + remetente) ──
  const reKey = firstEnv('RESEND_API_KEY');
  const reFrom = firstEnv('RESEND_FROM_EMAIL');
  if (reKey && reFrom) {
    ok.push('Resend (e-mails transacionais)');
  } else if (reKey || reFrom) {
    critical.push({ label: 'Resend incompleto', hint: 'defina RESEND_API_KEY e RESEND_FROM_EMAIL juntos' });
  } else {
    optional.push({ label: 'Resend ausente', hint: 'confirmações de aluguel/assinatura não serão enviadas (pagamentos seguem funcionando)' });
  }

  // ── Relatório ──
  console.log('───────────────────────────────────────────────');
  console.log(`[boot-check] Ambiente: ${IS_PROD ? 'PRODUÇÃO' : 'desenvolvimento'} · Provedor de storage: ${provider || 'NÃO CONFIGURADO'}`);
  if (ok.length) {
    for (const item of ok) console.log(`[boot-check]   OK        ${item}`);
  }
  for (const item of optional) {
    console.warn(`[boot-check]   OPCIONAL  ${item.label || item} — ${item.hint || ''}`);
  }
  for (const item of critical) {
    const tag = IS_PROD ? 'FALTANDO [PROD]' : 'FALTANDO';
    console.error(`[boot-check]   ${tag}  ${item.label} — ${item.hint || ''}`);
  }
  if (critical.length) {
    console.error('[boot-check] Áreas afetadas podem responder 503 até as variáveis serem configuradas.');
  }
  console.log('───────────────────────────────────────────────');

  return { ok: critical.filter(c => !c.label.startsWith('Storage')).length === 0, missing: critical.length };
}

module.exports = { runBootCheck };
