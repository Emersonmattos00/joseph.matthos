'use strict';

/* ============================================================
   api/_lib.js — Módulos internos consolidados (v12 — Auditoria)
   ------------------------------------------------------------
   Correções da auditoria v11:
   1. getAuthUser() com JOIN único (P2.2)
   2. parseCookies() rejeita cabeçalho com excesso de cookies (P2.3)
   3. sanitizeMetadata() amplia lista de campos sensíveis (P2.5)
   4. AUDIT_HASH_SECRET validado antecipadamente (P2.6)
   5. invalidatePlanCache() integrado ao _cache (P2.7)
   6. Variáveis Redis padronizadas (P2.6 cross-module)
   ============================================================ */

const crypto = require('crypto');
const { isIP } = require('node:net');
const jwt = require('jsonwebtoken');

if (typeof window !== 'undefined') {
  throw new Error('[_lib] Este módulo não pode ser importado no cliente.');
}

const IS_PROD = process.env.NODE_ENV === 'production';

// ─── JWT ────────────────────────────────────────────────────
const JWT_ISSUER = 'josephmatthos';
const JWT_AUDIENCE = 'josephmatthos-platform';
const ACCESS_TTL_SECONDS = 15 * 60;
const ACCESS_TTL = '15m';
const CLOCK_TOLERANCE_SEC = 5;

// ─── Cookies ────────────────────────────────────────────────
const ALLOW_INSECURE_COOKIE =
  !IS_PROD && process.env.ALLOW_INSECURE_COOKIE === 'true';

const AUTH_COOKIE = ALLOW_INSECURE_COOKIE
  ? 'jm_auth_access'
  : '__Host-jm_auth_access';

const REFRESH_COOKIE = ALLOW_INSECURE_COOKIE
  ? 'jm_auth_refresh'
  : '__Secure-jm_auth_refresh';

const AUTH_COOKIE_PATH = '/';
const REFRESH_COOKIE_PATH = '/api/auth';

const ACCESS_MAX_AGE = ACCESS_TTL_SECONDS;
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;

const VALID_PLANS = new Set(['free', 'premium', 'anual']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// P2.5: lista ampliada de campos sensíveis
const AUDIT_BLOCKED_FIELDS = new Set([
  'password', 'pass', 'passwd', 'pwd', 'senha',
  'password_hash', 'passwordhash', 'current_password', 'new_password',
  'token', 'access_token', 'accesstoken', 'refresh_token', 'refreshtoken',
  'jwt', 'jwttoken', 'bearer',
  'secret', 'client_secret', 'clientsecret', 'client_secret_key',
  'secretkey', 'private_key', 'privatekey',
  'authorization', 'cookie',
  'apikey', 'api_key', 'api-key',
  'credential', 'credentials',
  'session_token', 'sessiontoken', 'session_id', 'sessionid',
  'otp', 'totp', 'mfa_code', 'recovery_code',
  'card_number', 'cvv', 'cvc', 'credit_card',
]);

const AUDIT_MAX_METADATA_KEYS = 30;

const AUDIT_BLOCKED_NORMALIZED = new Set(
  [...AUDIT_BLOCKED_FIELDS].map(f => f.replace(/[_-]/g, '').toLowerCase())
);

const VALID_REASON_CODES = new Set([
  'ok', 'success',
  'invalid', 'invalid_input', 'invalid_credentials', 'invalid_password_length',
  'invalid_track_id', 'invalid_album_id', 'invalid_query',
  'rate_limited', 'rate_limit_unavailable', 'rate_limit_error',
  'email_exists', 'user_not_found', 'plan_not_found', 'artist_not_found',
  'album_not_found', 'track_not_found', 'not_found',
  'version_conflict', 'slug_conflict',
  'query_error', 'database_error', 'internal_error',
  'no_user_id', 'invalid_user_id', 'no_row', 'invalid_plan_value',
  'token_expired', 'token_invalid', 'session_invalid',
  'upload_failed', 'storage_error', 'not_configured',
  'forbidden', 'unauthorized', 'origin_not_allowed',
  'idempotent_replay', 'payment_failed', 'payment_pending',
  'refresh_race', 'refresh_expired', 'jwt_secret_invalid',
  'signup_ok', 'login_ok', 'refresh_ok', 'logout_ok',
  'mp_not_configured', 'value_mismatch', 'currency_mismatch',
  'order_not_found', 'product_not_found', 'rental_duplicate',
  'gateway_unavailable', 'preapproval_failed',
  'session_version_mismatch'
]);

function normalizeReason(reason) {
  if (!reason) return null;
  const code = String(reason).toLowerCase().trim().slice(0, 64);
  if (VALID_REASON_CODES.has(code)) return code;
  return 'other';
}

function normalizeOrigin(value) {
  try {
    const origin = new URL(String(value).trim()).origin;
    if (IS_PROD && !origin.startsWith('https://')) {
      console.warn('[_lib] ALLOWED_ORIGINS em produção deve usar HTTPS:', origin);
      return null;
    }
    return origin;
  } catch {
    return null;
  }
}

const ALLOWED_ORIGINS = new Set(
  String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean)
);

if (IS_PROD && ALLOWED_ORIGINS.size === 0) {
  console.error('[_lib] ALLOWED_ORIGINS não configurado em produção — CSRF bloqueará tudo.');
}

// P2.6: valida AUDIT_HASH_SECRET na inicialização
if (IS_PROD) {
  const auditSecret = String(process.env.AUDIT_HASH_SECRET || '').trim();
  if (auditSecret.length < 32) {
    console.error('[_lib] AUDIT_HASH_SECRET ausente ou curto em produção — auditorias de email falharão.');
  }
}

// ─── HTTP helpers ──────────────────────────────────────────
function sendJson(res, status, body) {
  if (res.headersSent) return;
  res.status(status);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (!res.getHeader('Cache-Control')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  res.end(JSON.stringify(body));
}

function methodNotAllowed(res, allow) {
  res.setHeader('Allow', allow);
  return sendJson(res, 405, { ok: false, error: 'Método não permitido.' });
}

function parseBody(req) {
  const body = req?.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  return body;
}

const MAX_COOKIE_HEADER_LEN = 16 * 1024;
const MAX_COOKIE_COUNT = 32;
const AUTH_COOKIE_NAMES = new Set([AUTH_COOKIE, REFRESH_COOKIE]);

// P2.3: rejeita cabeçalho inteiro se ultrapassar limites
function parseCookies(header) {
  // Objeto sem protótipo: nomes de cookies controlados pelo cliente não
  // podem sobrescrever propriedades herdadas como __proto__/constructor.
  const out = Object.create(null);
  if (!header) return out;
  const raw = String(header);
  if (raw.length > MAX_COOKIE_HEADER_LEN) {
    console.warn('[_lib] Cabeçalho de cookies excede limite de tamanho.');
    return out;
  }

  const items = raw.split(';');
  if (items.length > MAX_COOKIE_COUNT) {
    console.warn('[_lib] Cabeçalho com excesso de cookies:', items.length);
    return out;
  }

  let authDuplicate = false;
  for (const item of items) {
    const i = item.indexOf('=');
    if (i < 0) continue;
    const k = item.slice(0, i).trim();
    const v = item.slice(i + 1).trim();
    if (!k) continue;

    if (AUTH_COOKIE_NAMES.has(k) && Object.prototype.hasOwnProperty.call(out, k)) {
      console.warn('[_lib] cookie de autenticação duplicado:', k);
      authDuplicate = true;
      continue;
    }
    try { out[k] = decodeURIComponent(v); }
    catch { out[k] = v; }
  }

  if (authDuplicate) {
    delete out[AUTH_COOKIE];
    delete out[REFRESH_COOKIE];
  }
  return out;
}

function clientIp(req) {
  if (!req || typeof req !== 'object') return '';
  const headers = req.headers || {};

  // S-04a (auditoria 03/12/2026): x-vercel-forwarded-for só é confiável na
  // própria Vercel (que define VERCEL=1 e sobrescreve o header). Em outras
  // plataformas (ex.: Render), o header é controlado pelo CLIENTE — confiar
  // nele sem condição permite bypass de TODOS os rate limits (IP fictício
  // por requisição).
  const onVercel = process.env.VERCEL === '1' || process.env.VERCEL === 'true';
  const trustedProxyHeader = onVercel
    ? headers['x-vercel-forwarded-for']
    : (process.env.TRUST_X_REAL_IP === 'true' ? headers['x-real-ip'] : undefined);
  if (trustedProxyHeader) {
    const candidate = String(trustedProxyHeader).split(',')[0].trim();
    if (isIP(candidate)) return candidate.slice(0, 128);
  }

  if (!IS_PROD) {
    const forwarded = headers['x-forwarded-for'];
    if (forwarded) {
      const candidate = String(forwarded).split(',')[0].trim();
      if (isIP(candidate)) return candidate.slice(0, 128);
    }
  }

  const remote = req.socket?.remoteAddress;
  return remote && isIP(remote) ? remote.slice(0, 128) : '';
}

// ─── Cookies ───────────────────────────────────────────────
const SAFE_COOKIE_PATHS = new Set(['/', '/api/auth']);
const SAFE_SAME_SITE = new Set(['Lax', 'Strict', 'None']);

function buildCookie(name, value, maxAge, opts = {}) {
  const safeMaxAge = Math.max(0, Number(maxAge) || 0);
  const encoded = value ? encodeURIComponent(value) : '';

  const path = SAFE_COOKIE_PATHS.has(opts.path) ? opts.path : '/';
  const sameSite = SAFE_SAME_SITE.has(opts.sameSite) ? opts.sameSite : 'Lax';

  const parts = [
    name + '=' + encoded,
    'Max-Age=' + safeMaxAge,
    'Path=' + path,
    'HttpOnly',
    'SameSite=' + sameSite,
  ];

  // SameSite=None exige Secure nos navegadores, inclusive em desenvolvimento.
  if (IS_PROD || !ALLOW_INSECURE_COOKIE || sameSite === 'None') {
    parts.push('Secure');
  }

  return parts.join('; ');
}

function appendSetCookie(res, cookies) {
  const existing = res.getHeader('Set-Cookie');
  const list = Array.isArray(cookies) ? cookies : [cookies];
  if (!existing) res.setHeader('Set-Cookie', list);
  else if (Array.isArray(existing)) res.setHeader('Set-Cookie', existing.concat(list));
  else res.setHeader('Set-Cookie', [existing].concat(list));
}

function setAuthCookies(res, session) {
  if (!res || !session) throw new Error('Sessão inválida.');
  const accessToken = String(session.access_token || '');
  const refreshToken = String(session.refresh_token || '');
  if (!accessToken) throw new Error('Token de acesso ausente.');

  const list = [
    buildCookie(AUTH_COOKIE, accessToken, ACCESS_MAX_AGE, {
      path: AUTH_COOKIE_PATH,
      sameSite: 'Lax',
    }),
  ];
  if (refreshToken) {
    list.push(buildCookie(REFRESH_COOKIE, refreshToken, REFRESH_MAX_AGE, {
      path: REFRESH_COOKIE_PATH,
      sameSite: 'Strict',
    }));
  } else {
    list.push(buildCookie(REFRESH_COOKIE, '', 0, {
      path: REFRESH_COOKIE_PATH,
      sameSite: 'Strict',
    }));
  }
  appendSetCookie(res, list);
}

function clearAuthCookies(res) {
  if (!res) return;
  appendSetCookie(res, [
    buildCookie(AUTH_COOKIE, '', 0, { path: AUTH_COOKIE_PATH, sameSite: 'Lax' }),
    buildCookie(REFRESH_COOKIE, '', 0, { path: REFRESH_COOKIE_PATH, sameSite: 'Strict' }),
  ]);
}

function getAccessToken(req) {
  return parseCookies(req?.headers?.cookie || req?.headers?.Cookie)[AUTH_COOKIE] || '';
}

function getRefreshToken(req) {
  return parseCookies(req?.headers?.cookie || req?.headers?.Cookie)[REFRESH_COOKIE] || '';
}

// ─── getAuthUser com JOIN único (P2.2) ────────────────────
async function getAuthUser(req) {
  const accessToken = getAccessToken(req);
  if (!accessToken) return null;

  const secret = String(process.env.JWT_SECRET || '').trim();
  if (Buffer.byteLength(secret, 'utf8') < 32) {
    console.error('[_lib] JWT_SECRET ausente ou muito curto.');
    return null;
  }

  let payload;
  try {
    payload = jwt.verify(accessToken, secret, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      clockTolerance: CLOCK_TOLERANCE_SEC,
      ignoreExpiration: false,
    });
  } catch (error) {
    if (
      error.name !== 'TokenExpiredError' &&
      error.name !== 'JsonWebTokenError' &&
      error.name !== 'NotBeforeError'
    ) {
      console.error('[_lib] Erro inesperado na autenticação:', error.message);
    }
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  if (
    !payload ||
    typeof payload !== 'object' ||
    typeof payload.id !== 'string' ||
    !UUID_RE.test(payload.id) ||
    !Number.isFinite(payload.exp) ||
    !Number.isFinite(payload.iat) ||
    payload.exp <= payload.iat ||
    payload.iat > now + CLOCK_TOLERANCE_SEC ||
    now - payload.iat > ACCESS_TTL_SECONDS + CLOCK_TOLERANCE_SEC ||
    payload.exp - payload.iat > ACCESS_TTL_SECONDS + CLOCK_TOLERANCE_SEC ||
    !Number.isSafeInteger(payload.sv) ||
    payload.sv < 0 ||
    typeof payload.sid !== 'string' ||
    !UUID_RE.test(payload.sid)
  ) {
    return null;
  }

  try {
    const { db } = require('./_db');
    const { users, refreshTokens } = require('../src/schema.js');
    const { eq, and, isNull, gt } = require('drizzle-orm');

    // P2.2: JOIN único — valida usuário + sessão em uma consulta
    const nowIso = new Date().toISOString();
    const [row] = await db.select({
      id: users.id,
      email: users.email,
      role: users.role,
      sessionVersion: users.sessionVersion,
      sessionId: refreshTokens.sessionId,
    }).from(users)
      .innerJoin(refreshTokens, and(
        eq(refreshTokens.userId, users.id),
        eq(refreshTokens.sessionId, payload.sid),
        isNull(refreshTokens.revokedAt),
        gt(refreshTokens.expiresAt, nowIso)
      ))
      .where(eq(users.id, payload.id))
      .limit(1);

    if (!row) return null;
    if (!Number.isSafeInteger(Number(row.sessionVersion))) return null;
    if (Number(row.sessionVersion) !== payload.sv) return null;
    if (row.sessionId !== payload.sid) return null;

    return {
      id: row.id,
      email: row.email,
      role: row.role,
    };
  } catch (err) {
    const code = String(err.code || '');
    const networkCodes = new Set([
      'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET',
      'EHOSTUNREACH', 'EPIPE', 'EAI_AGAIN',
      '57P01', '57P02', '57P03', '53300',
    ]);
    if (networkCodes.has(code) || /^08[0-9A-Z]{3}$/i.test(code)) {
      const dbErr = new Error('DB_UNAVAILABLE');
      dbErr.code = 'DB_UNAVAILABLE';
      throw dbErr;
    }
    console.error('[_lib] getAuthUser consulta falhou:', code || err.message);
    return null;
  }
}

// ─── Rate limit ───────────────────────────────────────────
let _redis = null;
let _redisInitFailed = false;

function getRedis() {
  if (_redis) return _redis;
  if (_redisInitFailed) return null;
  // P2.6: padroniza variáveis (KV_* como fallback)
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) {
    if (IS_PROD) console.error('[_lib] Redis não configurado em produção — operações protegidas vão falhar.');
    _redisInitFailed = true;
    return null;
  }
  try {
    const { Redis } = require('@upstash/redis');
    _redis = new Redis({ url, token });
    return _redis;
  } catch (err) {
    console.error('[_lib] @upstash/redis não instalado — operações protegidas vão falhar.');
    _redisInitFailed = true;
    return null;
  }
}

// ─── S-09 (auditoria 04/12/2026): fallback em memória do rate limit ───
// Sem Upstash configurado (ou com o Redis fora do ar), o limiter fail-closed
// devolvia 503 PERMANENTE para signup/login — a plataforma ficava sem
// cadastro nem autenticação. Agora cai para uma janela deslizante em
// memória (por instância) e o serviço continua de pé, com proteção
// equivalente contra brute force em deployments de 1 instância.
const _memRateBuckets = new Map();
const _MEM_RATE_BUCKET_CAP = 5000;
let _memRateLastSweep = 0;

function memRateSweep(now) {
  if (now - _memRateLastSweep < 60_000) return;
  _memRateLastSweep = now;
  const maxAge = 24 * 3600 * 1000;
  for (const [k, arr] of _memRateBuckets) {
    const alive = arr.filter((t) => t > now - maxAge);
    if (alive.length === 0) _memRateBuckets.delete(k);
    else _memRateBuckets.set(k, alive);
  }
}

function memCheckAndIncrement(bucket, max, windowMs) {
  const now = Date.now();
  const windowStart = now - windowMs;
  memRateSweep(now);

  let arr = _memRateBuckets.get(bucket);
  if (!arr) { arr = []; _memRateBuckets.set(bucket, arr); }
  while (arr.length && arr[0] <= windowStart) arr.shift();

  if (arr.length >= max || arr.length >= _MEM_RATE_BUCKET_CAP) {
    const retryAfterMs = arr.length ? Math.max(arr[0] + windowMs - now, 1000) : windowMs;
    return { limited: true, retryAfterMs, reason: 'rate_limited' };
  }
  arr.push(now);
  return { limited: false, retryAfterMs: 0, reason: 'rate_limit_degraded' };
}

function memResetBucket(bucket) {
  _memRateBuckets.delete(bucket);
}

async function checkAndIncrement(bucket, max, windowMs = 15 * 60 * 1000, options = {}) {
  const failClosed =
    options && typeof options === 'object'
      ? options.failClosed !== false
      : true;

  if (typeof bucket !== 'string' || !bucket.trim() || bucket.length > 200) {
    return { limited: true, retryAfterMs: 1000, reason: 'invalid_input' };
  }
  if (!Number.isSafeInteger(max) || max < 1) {
    return { limited: true, retryAfterMs: 1000, reason: 'internal_error' };
  }
  if (!Number.isFinite(windowMs) || windowMs < 1000 || windowMs > 24 * 3600 * 1000) {
    return { limited: true, retryAfterMs: 1000, reason: 'internal_error' };
  }

  const redis = getRedis();
  if (!redis) {
    // S-09: fallback em memória — não derruba o serviço quando o Upstash
    // não está configurado. `failClosed` permanece aceito por compatibilidade.
    return memCheckAndIncrement(bucket, max, windowMs);
  }

  try {
    const key = `rl:${bucket}`;
    const now = Date.now();
    const windowStart = now - windowMs;

    // S-08 (auditoria 03/12/2026): guardamos o membro adicionado; se a
    // requisição for BLOQUEADA, ele é removido logo abaixo — tentativas
    // rejeitadas não consomem a janela (antes, um atacante podia renovar
    // um lockout de e-mail/IP indefinidamente só repetindo o spam).
    const member = `${now}:${crypto.randomBytes(8).toString('hex')}`;

    const multi = redis.multi();
    multi.zremrangebyscore(key, 0, windowStart);
    multi.zadd(key, { score: now, member });
    multi.zcard(key);
    multi.expire(key, Math.ceil(windowMs / 1000));

    const result = await multi.exec();
    if (!Array.isArray(result) || result.length < 3) {
      throw new Error('Resposta inválida do Redis.');
    }

    const count = Number(result[2]);
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error('Contagem inválida do rate limit.');
    }

    if (count > max) {
      try { await redis.zrem(key, member); } catch { /* best-effort */ }
      const oldest = await redis.zrange(key, 0, 0, { withScores: true });
      let retryAfterMs = windowMs;
      if (Array.isArray(oldest) && oldest[0]) {
        const scoreRaw = Array.isArray(oldest[0]) ? oldest[0][1] : oldest[0].score;
        const score = Number(scoreRaw);
        if (Number.isFinite(score) && score > 0) {
          retryAfterMs = Math.max(score + windowMs - now, 1000);
        }
      }
      return { limited: true, retryAfterMs, reason: 'rate_limited' };
    }
    return { limited: false, retryAfterMs: 0, reason: null };
  } catch (err) {
    console.warn('[_lib] rate limit Redis falhou — usando fallback em memória:', err.message);
    // S-09: erro do Redis não deve derrubar o serviço; degrada para memória.
    return memCheckAndIncrement(bucket, max, windowMs);
  }
}

async function resetBucket(bucket) {
  if (typeof bucket !== 'string' || !bucket.trim() || bucket.length > 200) return;
  memResetBucket(bucket);
  const redis = getRedis();
  if (!redis) return;
  try { await redis.del(`rl:${bucket}`); }
  catch (err) { console.warn('[_lib] resetBucket falhou:', err.message); }
}

const RATE_LIMIT_HASH_SECRET = () => {
  const s = String(process.env.RATE_LIMIT_HASH_SECRET || '').trim();
  if (s.length >= 32) return s;
  const j = String(process.env.JWT_SECRET || '').trim();
  if (j.length >= 32) return `rl:${j}`;
  return null;
};

function hashRateLimitKey(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError('Identificador de rate limit inválido.');
  }

  const normalized = value.trim().toLowerCase();
  const secret = RATE_LIMIT_HASH_SECRET();

  if (!secret) {
    if (IS_PROD) {
      throw new Error('[_lib] RATE_LIMIT_HASH_SECRET/JWT_SECRET ausente em produção.');
    }
    return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 32);
  }

  return crypto.createHmac('sha256', secret).update(normalized).digest('hex').slice(0, 32);
}

// ─── Auditoria ────────────────────────────────────────────
const AUDIT_HASH_SECRET = () => {
  const s = String(process.env.AUDIT_HASH_SECRET || '').trim();
  if (s.length < 32) return null;
  return s;
};

function resolveAuditTable(event, override) {
  if (override === 'admin') return 'admin_audit';
  if (override === 'auth') return 'auth_audit_log';
  const e = String(event || '').toLowerCase();
  // PATCH-AUDITORIA (M1): 'user.plan' ampliado para 'user.' — cobre
  // user.delete (anonimização LGPD). 'download.' adicionado — cobre
  // download.single/download.album (distribuição de áudio pago).
  // Ambos antes caíam em auth_audit_log e ficavam invisíveis na
  // aba Auditoria do painel (handleGetAudit lê só admin_audit).
  const adminPrefixes = ['admin_', 'admin.', 'content.', 'upload', 'user.', 'download.', 'album.', 'track.', 'plan.', 'payment.', 'sales.'];
  if (adminPrefixes.some(prefix => e.startsWith(prefix))) return 'admin_audit';
  return 'auth_audit_log';
}

function hashEmail(email) {
  const value = String(email).trim().toLowerCase();
  const secret = AUDIT_HASH_SECRET();
  if (!secret) {
    if (IS_PROD) {
      throw new Error('[_lib] AUDIT_HASH_SECRET ausente em produção.');
    }
    console.warn('[_lib] AUDIT_HASH_SECRET ausente em dev — usando SHA-256.');
    return crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);
  }
  return crypto.createHmac('sha256', secret).update(value).digest('hex').slice(0, 32);
}

function isBlockedAuditKey(key) {
  const norm = String(key).toLowerCase().replace(/[_-]/g, '');
  return AUDIT_BLOCKED_NORMALIZED.has(norm);
}

function sanitizeMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const clean = Object.create(null);
  let count = 0;
  for (const [k, v] of Object.entries(metadata)) {
    if (count >= AUDIT_MAX_METADATA_KEYS) break;
    if (isBlockedAuditKey(k)) continue;
    if (v === null || v === undefined) continue;

    const key = String(k).slice(0, 64);
    if (typeof v === 'string') clean[key] = v.slice(0, 500);
    else if (typeof v === 'number' && Number.isFinite(v)) clean[key] = v;
    else if (typeof v === 'boolean') clean[key] = v;
    else if (typeof v === 'object') clean[key] = '[object]';
    count++;
  }
  return count > 0 ? clean : null;
}

function buildAuthAuditPayload(event, opts) {
  const { email, userId, ip, userAgent, success, reason } = opts;
  return {
    event: String(event || 'unknown').slice(0, 64),
    email_hash: email ? hashEmail(email) : null,
    user_id: userId && UUID_RE.test(String(userId)) ? String(userId) : null,
    ip: ip && isIP(ip) ? ip : null,
    user_agent: userAgent ? String(userAgent).slice(0, 512) : null,
    success: !!success,
    reason: normalizeReason(reason),
    created_at: new Date().toISOString(),
  };
}

function buildAdminAuditPayload(event, opts) {
  const { actor, target, ip, userAgent, success, reason, metadata } = opts;
  const meta = {
    ...(sanitizeMetadata(metadata) || {}),
    ...(typeof success === 'boolean' ? { success } : {}),
  };
  const code = normalizeReason(reason);
  if (code) meta.reason = code;

  return {
    action: String(event || 'unknown').slice(0, 64),
    actor: actor ? String(actor).slice(0, 120) : null,
    target: target ? String(target).slice(0, 200) : null,
    metadata: Object.keys(meta).length ? meta : null,
    ip: ip && isIP(ip) ? ip : null,
    user_agent: userAgent ? String(userAgent).slice(0, 512) : null,
    created_at: new Date().toISOString(),
  };
}

async function audit(event, options = {}) {
  try {
    const table = resolveAuditTable(event, options.table);
    const opts = { ...options };
    if (
      typeof opts.success !== 'boolean' &&
      /\.(success|ok)$|_ok$|\.signup$|\.login\.success$/.test(String(event))
    ) {
      opts.success = true;
    }
    const payload = table === 'admin_audit'
      ? buildAdminAuditPayload(event, opts)
      : buildAuthAuditPayload(event, opts);

    try {
      console.info('[_lib audit]', JSON.stringify({
        table,
        event: payload.event || payload.action,
        success: opts.success,
        reason: normalizeReason(opts.reason),
      }));
    } catch {}

    try {
      const { db } = require('./_db');
      const schema = require('../src/schema.js');
      if (table === 'admin_audit') {
        await db.insert(schema.adminAudit).values({
          actor: payload.actor || null,
          action: payload.action,
          target: payload.target || null,
          metadata: payload.metadata || null,
          ip: payload.ip || null,
          userAgent: payload.user_agent || null,
        });
      } else {
        await db.insert(schema.authAuditLog).values({
          event: payload.event,
          emailHash: payload.email_hash || null,
          userId: payload.user_id || null,
          ip: payload.ip || null,
          userAgent: payload.user_agent || null,
          success: !!payload.success,
          reason: payload.reason || null,
        });
      }
    } catch (err) {
      console.error(`[_lib] audit persist erro (${table}):`, err.code || err.message);
    }
  } catch (err) {
    console.error('[_lib] audit unexpected error:', err.message);
  }
}

// ─── Plano efetivo ────────────────────────────────────────
const PLAN_CACHE_TTL_SEC = 60;

function resolveDbSql() {
  try {
    const dbMod = require('./_db');
    if (typeof dbMod.sql === 'function') return dbMod.sql;
    if (typeof dbMod.sqlNeon === 'function') return dbMod.sqlNeon;
    if (typeof dbMod.default === 'function') return dbMod.default;
    return null;
  } catch {
    return null;
  }
}

// UP-02: código de plano a partir de nome + intervalo (sem acentos;
// nome free/grátis vence o intervalo). Mesma regra usada pelo painel.
function normalizePlanCode(name, intervalUnit) {
  const strip = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const n = strip(name);
  const u = strip(intervalUnit);
  if (n.includes('free') || n.includes('gratis')) return 'free';
  if (n.includes('anual') || u === 'year') return 'anual';
  if (n.includes('premium') || u === 'month') return 'premium';
  return null;
}

// UP-02: plano efetivo de UM usuário a partir das tabelas (sem a view).
// subRows: status, current_period_end, plan_name, interval_unit (JOIN plans).
// rentRows: status, expires_at. Aceita Date ou string ISO nos tempos.
function computePlanFromRows(subRows, rentRows) {
  const toMs = (v) => {
    if (v instanceof Date) return v.getTime();
    if (typeof v === 'string' || typeof v === 'number') {
      const t = Date.parse(v);
      return Number.isFinite(t) ? t : NaN;
    }
    return NaN;
  };
  const now = Date.now();

  let best = null;
  for (const s of subRows || []) {
    if (String(s.status || '') !== 'ACTIVE') continue;
    const end = toMs(s.current_period_end);
    if (!Number.isFinite(end) || end <= now) continue;
    if (!best || end > best.end) {
      best = { end, planName: String(s.plan_name || ''), intervalUnit: String(s.interval_unit || '') };
    }
  }
  if (best) {
    const code = normalizePlanCode(best.planName, best.intervalUnit);
    if (code) return code;
  }
  for (const r of rentRows || []) {
    if (String(r.status || '') !== 'ACTIVE') continue;
    const exp = toMs(r.expires_at);
    if (Number.isFinite(exp) && exp > now) return 'premium';
  }
  return 'free';
}

async function getPlanForUserDetailed(userId) {
  if (!userId) {
    return { plan: 'free', degraded: true, reason: 'no_user_id' };
  }
  if (typeof userId !== 'string' || !UUID_RE.test(userId)) {
    return { plan: 'free', degraded: true, reason: 'invalid_user_id' };
  }

  const cacheKey = `plan:${userId}`;
  const redis = getRedis();
  if (redis) {
    try {
      const cached = await redis.get(cacheKey);
      if (cached && VALID_PLANS.has(cached)) {
        return { plan: cached, degraded: false, reason: 'ok' };
      }
    } catch {}
  }

  let plan = 'free';
  let degraded = false;
  let reason = 'ok';
  // UP-02: recalcula o plano direto das tabelas (normalizePlanCode) para o
  // usuário NÃO voltar a 'free' quando a view não puder ser usada.
  const planFromTables = async (fallbackReason) => {
    const sql = resolveDbSql();
    if (!sql) throw new Error('DB_SQL_UNAVAILABLE');
    const subRes = await sql`SELECT s.status, s.current_period_end, p.name AS plan_name, p.interval_unit
      FROM subscriptions s LEFT JOIN plans p ON p.id = s.plan_id
      WHERE s.user_id = ${userId}`;
    const rentRes = await sql`SELECT status, expires_at FROM rentals WHERE user_id = ${userId}`;
    const subs = Array.isArray(subRes) ? subRes : (subRes?.rows || []);
    const rents = Array.isArray(rentRes) ? rentRes : (rentRes?.rows || []);
    const fallbackPlan = computePlanFromRows(subs, rents);
    if (!VALID_PLANS.has(fallbackPlan)) throw new Error('fallback_invalid_plan');
    plan = fallbackPlan;
    degraded = false;
    reason = fallbackReason;
  };
  try {
    const sql = resolveDbSql();
    if (!sql) throw new Error('DB_SQL_UNAVAILABLE');
    const rows = await sql`SELECT plan FROM effective_plan WHERE user_id = ${userId} LIMIT 1`;
    const list = Array.isArray(rows) ? rows : (rows?.rows || []);
    if (!list.length) {
      plan = 'free';
      reason = 'no_row';
    } else {
      const candidate = list[0].plan;
      if (VALID_PLANS.has(candidate)) {
        plan = candidate;
        reason = 'ok';
      } else {
        // A view existe mas devolveu um valor fora dos slugs válidos — o nome
        // comercial do plano (ex.: "Premium Anual") em vez do tier. Recalcula
        // das tabelas em vez de degradar o usuário para free.
        await planFromTables('fallback_invalid_view_value');
      }
    }
  } catch (err) {
    try {
      await planFromTables('fallback_no_view');
    } catch (err2) {
      degraded = true;
      reason = 'query_error';
      console.warn('[_lib] getPlanForUserDetailed query falhou:', err.message, '| fallback:', err2.message);
    }
  }

  if (redis && !degraded) {
    try { await redis.set(cacheKey, plan, { ex: PLAN_CACHE_TTL_SEC }); } catch {}
  }
  return { plan, degraded, reason };
}

/** NUNCA use para autorizar compras/assinaturas. Use getPlanForUserDetailed. */
async function getPlanForUser(userId) {
  const result = await getPlanForUserDetailed(userId);
  return result.plan;
}

async function invalidatePlanCache(userId) {
  if (typeof userId !== 'string' || !UUID_RE.test(userId)) return;
  const redis = getRedis();
  if (!redis) return;
  try { await redis.del(`plan:${userId}`); } catch {}
}

// ─── CSRF ─────────────────────────────────────────────────
// Origem do próprio host que atendeu a requisição (same-origin). O site pode
// ser acessado pelo domínio da Vercel OU por domínio próprio — em requisições
// legítimas da própria página, o Origin que o navegador envia é exatamente o
// Host atingido. Um atacante controla o Origin, mas nunca o Host de destino,
// então aceitar origin === host é seguro contra CSRF.
// Quando há proxy reverso (nginx/Vercel), o Host interno pode ser reescrito —
// o X-Forwarded-Host (definido pelo proxy, não pelo atacante) tem prioridade.
function reqHostOrigin(req) {
  const rawHost = String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase()
    || String(req?.headers?.host || '').trim().toLowerCase();
  if (!rawHost || !/^[a-z0-9][a-z0-9.-]*(?::\d+)?$/.test(rawHost)) return null;
  return `${IS_PROD ? 'https' : 'http'}://${rawHost}`;
}

// Mesmo site: aceita www/apex/subdomínios do próprio domínio (ex.:
// www.josephmatthos.com.br ↔ josephmatthos.com.br ↔ app.josephmatthos.com.br).
// Compara SEMPRE contra o host DA PRÓPRIA requisição — um Origin de outro
// domínio (evil.com) nunca bate, então o CSRF segue bloqueado.
function hostNoWww(h) {
  return String(h || '').trim().toLowerCase().replace(/^www\./, '').split(':')[0];
}
function isSameSiteHost(originUrl, req) {
  try {
    const o = new URL(String(originUrl).trim());
    const fwdHost = String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
    const reqHost = String(req?.headers?.host || '').trim().toLowerCase();
    const own = hostNoWww(fwdHost || reqHost);
    const other = hostNoWww(o.hostname);
    if (!own || !other) return false;
    if (IS_PROD && o.protocol !== 'https:') return false;
    return own === other || own.endsWith('.' + other) || other.endsWith('.' + own);
  } catch { return false; }
}

function checkOrigin(req) {
  const sameOrigin = reqHostOrigin(req);

  if (!ALLOWED_ORIGINS.size && !sameOrigin) {
    console.warn('[_lib] ALLOWED_ORIGINS não configurado. Bloqueando requisições mutantes.');
    return false;
  }

  const rawOrigin = req.headers?.origin;
  const referer = req.headers?.referer;

  if (rawOrigin) {
    const origin = normalizeOrigin(rawOrigin);
    if (!origin) return false;
    if (ALLOWED_ORIGINS.has(origin) || (sameOrigin && origin === sameOrigin)) return true;
    // Tolerância ao mesmo site (www/apex/subdomínio) e ao Host reescrito por proxy.
    return isSameSiteHost(origin, req);
  }

  if (referer) {
    try {
      const refOrigin = new URL(String(referer).trim()).origin;
      if (ALLOWED_ORIGINS.has(refOrigin) || (sameOrigin && refOrigin === sameOrigin)) return true;
      if (isSameSiteHost(refOrigin, req)) return true;
    } catch {}
    return false;
  }

  return false;
}

function validatedOrigin(req) {
  if (!req || typeof req !== 'object') return null;
  const raw = req.headers?.origin;
  if (!raw) return null;
  const origin = normalizeOrigin(raw);
  if (!origin) return null;
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  const sameOrigin = reqHostOrigin(req);
  if (sameOrigin && origin === sameOrigin) return origin;
  return isSameSiteHost(origin, req) ? origin : null;
}

// ─── HMAC ─────────────────────────────────────────────────
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const MAX_HMAC_TOKEN_LEN = 4096;
const MAX_HMAC_AGE_MS = 24 * 3600 * 1000;

function signHmac(payload, secret) {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new Error('Segredo HMAC inválido.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Payload HMAC inválido.');
  }
  if (!Number.isFinite(payload.iat) || payload.iat <= 0) {
    throw new Error('Payload HMAC deve ter iat numérico positivo (ms).');
  }

  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyHmac(token, secret, maxAgeMs = 4 * 3600 * 1000) {
  if (typeof token !== 'string' || token.length > MAX_HMAC_TOKEN_LEN) return null;
  if (typeof secret !== 'string' || secret.length < 16) return null;
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return null;
  if (maxAgeMs > MAX_HMAC_AGE_MS) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  if (!BASE64URL_RE.test(body) || !BASE64URL_RE.test(sig)) return null;

  try {
    const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    const actualBuffer = Buffer.from(sig);
    const expectedBuffer = Buffer.from(expected);
    if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) return null;

    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      !Number.isFinite(payload.iat) ||
      payload.iat <= 0
    ) return null;

    const now = Date.now();
    if (payload.iat > now + 30_000) return null;
    if (now - payload.iat > maxAgeMs) return null;
    return payload;
  } catch {
    return null;
  }
}

// ─── Senha ────────────────────────────────────────────────
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SCRYPT_KEYLEN = 64;

function generateScryptHash(password) {
  return new Promise((resolve, reject) => {
    try {
      if (typeof password !== 'string' || password.length < 1 || password.length > 200) {
        return reject(new Error('Senha inválida.'));
      }
      const salt = crypto.randomBytes(16);
      crypto.scrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTS, (err, derived) => {
        if (err) return reject(err);
        resolve(`scrypt$${salt.toString('hex')}$${derived.toString('hex')}`);
      });
    } catch (e) {
      reject(e);
    }
  });
}

function verifyScrypt(password, storedHash) {
  return new Promise((resolve) => {
    try {
      if (typeof password !== 'string' || password.length < 1 || password.length > 200) return resolve(false);
      if (typeof storedHash !== 'string') return resolve(false);
      const parts = storedHash.split('$');
      if (parts.length !== 3 || parts[0] !== 'scrypt') return resolve(false);
      const [, saltHex, hashHex] = parts;
      if (!/^[a-f0-9]{32,128}$/i.test(saltHex)) return resolve(false);
      if (!/^[a-f0-9]{128}$/i.test(hashHex)) return resolve(false);
      const salt = Buffer.from(saltHex, 'hex');
      const expected = Buffer.from(hashHex, 'hex');
      crypto.scrypt(password, salt, expected.length, SCRYPT_OPTS, (err, derived) => {
        if (err || !derived) return resolve(false);
        try {
          resolve(derived.length === expected.length && crypto.timingSafeEqual(derived, expected));
        } catch { resolve(false); }
      });
    } catch { resolve(false); }
  });
}

function timingSafeEq(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// ─── DB não configurado (FIX 07/12/2026 — "não acessa os dados") ──────
// O stub de degradação do _db.js lança code DATABASE_NOT_CONFIGURED quando
// DATABASE_URL está ausente/inválida no ambiente. Isso é CONFIGURAÇÃO
// ausente, não bug de código — deve virar 503 claro, nunca 500 genérico.
// Erros podem chegar embrulhados (DrizzleQueryError → causa), então percorre
// a cadeia de causes até 5 níveis. Usado por admin/stream/payments.
function isDbNotConfiguredError(err) {
  let current = err;
  for (let depth = 0; current && depth < 5; depth++) {
    if (String(current.code || '') === 'DATABASE_NOT_CONFIGURED') return true;
    current = current.cause;
  }
  return false;
}

// ─── Exports ──────────────────────────────────────────────
module.exports = {
  IS_PROD, VALID_PLANS, ALLOWED_ORIGINS,
  JWT_ISSUER, JWT_AUDIENCE, ACCESS_TTL, ACCESS_TTL_SECONDS,
  sendJson, methodNotAllowed, parseBody, parseCookies, clientIp,
  setAuthCookies, clearAuthCookies, getAccessToken, getRefreshToken, getAuthUser,
  AUTH_COOKIE, REFRESH_COOKIE, AUTH_COOKIE_PATH, REFRESH_COOKIE_PATH,
  ACCESS_MAX_AGE, REFRESH_MAX_AGE,
  checkAndIncrement, resetBucket, hashRateLimitKey,
  audit,
  getPlanForUser, getPlanForUserDetailed, invalidatePlanCache,
  normalizePlanCode, computePlanFromRows,
  checkOrigin, validatedOrigin,
  signHmac, verifyHmac,
  generateScryptHash, verifyScrypt, timingSafeEq,
  isDbNotConfiguredError,
};
