'use strict';

/* ============================================================
   api/stream.js — Entrega segura de áudio (FIX da auditoria
   de 27/11/2026, sobre a reescrita 302)
   ------------------------------------------------------------
   Mantém: entrega via 302 (F-04), autorização Premium/Aluguel,
   rate limit diferenciado, CORS restrito a ALLOWED_ORIGINS.

   Corrige (P0):
   S1  Parâmetro: o frontend chama /api/stream?trackId=… (site.js
       L1867/L1939, player.js L1065). A reescrita lia req.query.id —
       toda chamada virava INVALID_TRACK_ID. Agora: trackId
       (primário) com fallback ?id para compatibilidade.
   S2  Rate limit: _cache.checkStreamRateLimit devolve
       { success, reason } — a reescrita testava .ok (sempre
       undefined → 429 eterno). Padrão restaurado do stream antigo:
       success===false → 503 (indisponível/IP ausente) ou 429 (excesso).
   S3  Nível de acesso decidido NO SERVIDOR (como no stream antigo):
       usuário Premium ou aluguel ativo → áudio completo mesmo sem
       ?type=full (o frontend nunca envia type). ?type=full|download
       continua aceito como pedido explícito (403 se não autorizado).
       Também restaura o fallback track.streamKey || track.fullPath.
   S4  CDN de prévia (REVISADO na UP-03, 28/11/2026): a env
       R2_PUBLIC_BASE_URL tem prioridade; sem env, cai no CDN
       público do bucket (comportamento original). A versão que
       exigia env-only quebrava o player em deploys sem a variável
       (503 CDN_UNAVAILABLE em toda prévia — "falha ao carregar").

   Corrige (V2 — auditoria de 29/11/2026):
   S6  Prévia com fallback de coluna: previewPath || previewKey.
       Registros legados (importações antigas / scripts de correção)
       podem ter somente preview_key preenchida — a versão anterior
       devolvia PREVIEW_NOT_AVAILABLE (404) para essas faixas. O
       áudio completo já tinha fallback análogo (S3).
   S7  302 com Cache-Control: private, no-store — o destino do
       redirect reflete a decisão de autorização (prévia pública vs.
       URL assinada premium) e não deve ser reutilizado pelo
       navegador após logout, downgrade ou expiração de aluguel.

   Corrige (PREV-01 — 08/12/2026, "rádio toca prévia para premium"):
   S8  O portão da rádio (fetchRadioPlan) e o /me decidem premium
       pela resolução canônica da plataforma (view effective_plan →
       computePlanFromRows em _lib.js): assinatura ACTIVE com
       current_period_end > agora OU aluguel ACTIVE — o
       current_period_start NÃO participa e qualquer aluguel ativo
       já dá plano premium. Este endpoint re-implementava uma regra
       mais estrita (exigia também current_period_start <= agora e
       só aceitava aluguel da faixa/álbum exato) — quem passava no
       portão do rádio recebia prévia na fila inteira. Agora o
       nível completo usa a MESMA fonte (getPlanForUserDetailed);
       o teste de aluguel faixa/álbum permanece como caminho extra
       quando a resolução de plano degradar (fail-closed). Admin
       (role ADMIN, operador do produto) recebe completo para QA.

   Corrige (STREAM-FIX — 14/12/2026):
   S9  access_token expirado (TTL 15m) mas refresh_token válido →
       401 AUTH_EXPIRED (em vez de cair silenciosamente em prévia).
       O player chama POST /api/auth?action=refresh e tenta de novo.
   ============================================================ */

const { eq, and, gt, lte, or, isNull } = require('drizzle-orm');
const { db } = require('./_db');
const { tracks, rentals } = require('../src/schema.js');
const { getAuthUser, getRefreshToken, getPlanForUserDetailed, clientIp, ALLOWED_ORIGINS, isDbNotConfiguredError } = require('./_lib');
const { checkStreamRateLimit } = require('./_cache');
const {
  getPublicBaseUrl, getFullDeliveryUrl, publicBaseUrlEnvValue
} = require('./_storage');

// CDN pública de prévias (S4 revisado — UP-03; PC-01): getPublicBaseUrl
// prioriza STORAGE_PUBLIC_BASE_URL (alias R2_PUBLIC_BASE_URL, https) e cai
// no CDN público padrão do R2 sem lançar erro — prévia/playback
// não podem depender de envs quebradas. O identificador é público por
// natureza (o navegador recebe o 302 em toda reprodução); o warn mantém
// a ausência da env visível nos logs.
const CDN_BASE = getPublicBaseUrl();
if (!/^https:\/\/[^/]+$/.test(publicBaseUrlEnvValue())) {
  console.warn(
    '[stream] STORAGE_PUBLIC_BASE_URL ausente/inválida — prévias e fallback sem domínio público definido (defina a env apontando para o domínio Cloudflare do bucket).'
  );
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function encodeObjectKey(key) {
  return String(key).split('/').map(encodeURIComponent).join('/');
}

function sendError(res, status, code, message = '') {
  res.setHeader('Content-Type', 'application/json');
  return res.status(status).json({ ok: false, error: code, message: message || code });
}

// S7: redirect de decisão de autorização nunca é cacheável
function sendRedirect(res, url) {
  res.setHeader('Cache-Control', 'private, no-store');
  return res.redirect(302, url);
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  // ALLOWED_ORIGINS é um Set (de _lib.js) — usar .has(), não .includes (S5)
  if (origin && ALLOWED_ORIGINS && ALLOWED_ORIGINS.size && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
}

const __apiHandler = async (req, res) => {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendError(res, 405, 'METHOD_NOT_ALLOWED');
  }

  /* 1. IP do cliente (padrão do stream antigo: 503 se ausente) */
  const ip = clientIp(req);
  if (!ip) {
    return sendError(res, 503, 'CLIENT_IP_UNAVAILABLE',
      'Não foi possível identificar a origem da requisição.');
  }

  /* 2. Rate limit — contrato real de _cache: { success, reason } (S2) */
  const rl = await checkStreamRateLimit(ip);
  if (!rl || rl.success === false) {
    if (rl?.reason === 'rate_limit_unavailable' || rl?.reason === 'missing_or_invalid_ip') {
      return sendError(res, 503, 'RATE_LIMIT_UNAVAILABLE',
        'Serviço temporariamente indisponível.');
    }
    return sendError(res, 429, 'RATE_LIMIT_EXCEEDED',
      'Muitas requisições. Tente novamente mais tarde.');
  }

  /* 3. ID da faixa — trackId é o contrato do frontend (S1) */
  const trackId = String(req.query?.trackId || req.query?.id || '').trim();
  if (!trackId || !UUID_RE.test(trackId)) {
    return sendError(res, 400, 'INVALID_TRACK_ID');
  }

  /* 4. Busca da faixa (dentro de try — falha de DB responde JSON, não 500 cru) */
  let track;
  try {
    [track] = await db.select({
      id: tracks.id,
      albumId: tracks.albumId,
      title: tracks.title,
      fullPath: tracks.fullPath,
      previewPath: tracks.previewPath,
      previewKey: tracks.previewKey, // S6: fallback para registros legados
      streamKey: tracks.streamKey,
      status: tracks.status
    }).from(tracks).where(eq(tracks.id, trackId)).limit(1);
  } catch (dbErr) {
    console.error('[stream] erro de banco na busca da faixa:', dbErr.code || dbErr.message);
    // FIX 07/12/2026: DATABASE_NOT_CONFIGURED = env ausente → 503 claro
    // (o player mostra "indisponível" em vez de erro genérico).
    if (isDbNotConfiguredError(dbErr)) {
      return sendError(res, 503, 'DATABASE_NOT_CONFIGURED');
    }
    return sendError(res, 500, 'INTERNAL_STREAM_ERROR');
  }

  if (!track || track.status !== 'PUBLISHED') {
    return sendError(res, 404, 'TRACK_NOT_FOUND');
  }

  /* 5. Autorização decidida no servidor (S3).
     Pedidos explícitos ?type=full|download exigem acesso;
     sem type, serve o melhor nível autorizado (comportamento antigo).

     S8 (PREV-01): plano premium resolvido pela MESMA fonte do /me
     e do portão da rádio (getPlanForUserDetailed — view
     effective_plan com fallback computePlanFromRows). O teste
     estrito de subscription (current_period_start <= agora) e o
     filtro de aluguel por faixa/álbum ficam como caminho EXTRA
     quando a resolução de plano degradar ou não liberar. */
  const explicitFull = ['full', 'download'].includes(String(req.query?.type || '').trim());

  let accessLevel = 'preview';
  let authUser = null;
  let hasRefreshToken = false;

  try {
    authUser = await getAuthUser(req).catch(() => null);
    if (authUser) {
      if (authUser.role === 'ADMIN') {
        // Operador do produto: QA do catálogo sempre em áudio completo.
        accessLevel = 'full';
      } else {
        // Plano efetivo canônico — mesma fonte do /me e do portão da rádio.
        // Degradação (DB/Redis fora) devolve plan 'free' → cai no teste
        // de aluguel abaixo (fail-closed, sem liberar o catálogo).
        const planInfo = await getPlanForUserDetailed(authUser.id).catch(() => null);
        if (planInfo && planInfo.degraded === false &&
            (planInfo.plan === 'premium' || planInfo.plan === 'anual')) {
          accessLevel = 'full';
        }
      }

      if (accessLevel !== 'full') {
        // Aluguel da faixa exata OU do álbum inteiro ao qual ela pertence
        // (produtos de álbum criam rentals com trackId NULL — sem isto o
        // aluguel de álbum pago nunca liberava o áudio completo).
        const rentalConds = [
          eq(rentals.userId, authUser.id),
          eq(rentals.status, 'ACTIVE'),
          lte(rentals.startsAt, new Date().toISOString()),
          gt(rentals.expiresAt, new Date().toISOString()),
          track.albumId
            ? or(
                eq(rentals.trackId, trackId),
                and(eq(rentals.albumId, track.albumId), isNull(rentals.trackId))
              )
            : eq(rentals.trackId, trackId),
        ];
        const [rental] = await db.select({ id: rentals.id })
          .from(rentals)
          .where(and(...rentalConds)).limit(1);
        if (rental) accessLevel = 'full';
      }
    }
  } catch (authErr) {
    console.error('[stream] falha ao autorizar acesso:', authErr.code || authErr.message);
    // Fail-closed para pedidos explícitos; prévia pública segue disponível.
  }

  // STREAM-FIX (S9): access_token expirado mas há refresh_token válido →
  // 401 AUTH_EXPIRED (em vez de cair silenciosamente em prévia).
  // O player chama POST /api/auth?action=refresh e tenta de novo.
  if (accessLevel !== 'full' && !authUser) {
    const rt = getRefreshToken(req);
    if (rt) {
      hasRefreshToken = true;
      return sendError(res, 401, 'AUTH_EXPIRED', 'Sessão expirada. Renove e tente novamente.');
    }
  }

  if (explicitFull && accessLevel !== 'full') {
    return sendError(res, 403, 'PREMIUM_REQUIRED',
      'Assine o Premium ou alugue esta faixa.');
  }

  /* 6. Entrega (302 — F-04) */
  try {
    if (accessLevel === 'full') {
      const objectKey = track.streamKey || track.fullPath; // S3: fallback antigo
      if (!objectKey) return sendError(res, 404, 'FULL_AUDIO_NOT_AVAILABLE');

      // PC-01: valida a URL assinada (GET 1 byte) e cai no CDN público
      // quando credenciais/bucket S3 estiverem quebrados.
      const d = await getFullDeliveryUrl(objectKey);
      if (d.error) throw new Error(d.error);
      return sendRedirect(res, d.url);
    }

    // Prévia → CDN pública (S4: env primeiro, fallback no CDN do bucket)
    if (!CDN_BASE || !CDN_BASE.startsWith('https://')) {
      console.error('[stream] STORAGE_PUBLIC_BASE_URL ausente/inválida para prévias.');
      return sendError(res, 503, 'CDN_UNAVAILABLE',
        'Serviço de áudio temporariamente indisponível.');
    }
    const previewKey = track.previewPath || track.previewKey; // S6: fallback legado
    if (!previewKey) return sendError(res, 404, 'PREVIEW_NOT_AVAILABLE');

    return sendRedirect(res, `${CDN_BASE}/${encodeObjectKey(previewKey)}`);
  } catch (storageErr) {
    console.error('[stream] falha na entrega:', storageErr.message);
    if (!res.headersSent) {
      return sendError(res, 503, 'AUDIO_STORAGE_UNAVAILABLE',
        'Serviço de áudio temporariamente indisponível.');
    }
  }
};

// RG-01: guarda de runtime — exceção/rejeição de topo nunca derruba a função
// serverless com FUNCTION_INVOCATION_FAILED; loga o erro real e responde JSON 500.
const { runWithGuard: __runWithGuard } = require('./_runtime-guard');
module.exports = async (req, res) => __runWithGuard('stream', req, res, () => __apiHandler(req, res));
