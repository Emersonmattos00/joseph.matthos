// @vitest-environment node
/* ============================================================
   tests/stream-auth.test.js — Autorização de áudio em /api/stream
   ------------------------------------------------------------
   PREV-01 (08/12/2026 — "rádio toca prévia para premium"): o
   stream re-implementava a regra de premium de forma mais estrita
   que a fonte canônica usada pelo /me e pelo portão da rádio
   (getPlanForUserDetailed → view effective_plan /
   computePlanFromRows). Quem passava no portão do rádio recebia
   prévia na fila inteira. Regressão trava o contrato:

     · plano premium/anual (fonte canônica)      → 388 áudio completo
     · role ADMIN                                → 388 áudio completo
     · plano degradado + aluguel da faixa/álbum  → 388 áudio completo
     · free sem aluguel (anônimo incluso)        → 388 prévia CDN
     · resolução de plano quebrou + sem aluguel  → prévia (fail-closed)
     · ?type=full sem acesso                     → 403 PREMIUM_REQUIRED

   As dependências de infra (_db, _lib, _cache, _storage,
   _runtime-guard, src/schema) são injetadas via require.cache —
   o handler roda de verdade (status, redirects e entrega).
   ============================================================ */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const STREAM_PATH = require.resolve('../api/stream.js');
const DB_PATH = require.resolve('../api/_db.js');
const LIB_PATH = require.resolve('../api/_lib.js');
const CACHE_PATH = require.resolve('../api/_cache.js');
const STORAGE_PATH = require.resolve('../api/_storage.js');
const GUARD_PATH = require.resolve('../api/_runtime-guard.js');
const SCHEMA_PATH = require.resolve('../src/schema.js');

const TRACK_ID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
const ALBUM_ID = '9b2f1c3d-1111-42cd-8e21-77aa55bb33cc';

function injectFake(name, exports) {
  require.cache[name] = { id: name, filename: name, loaded: true, exports };
}

const schemaFakes = {
  tracks: { __table: 'tracks' },
  rentals: { __table: 'rentals' }
};

function loadStream({ planInfo = null, rentalRows = [], role = 'CUSTOMER', userId = TRACK_ID, refreshToken = null } = {}) {
  // Fake do Drizzle: select().from(table).where(...).limit(n)
  const trackRow = {
    id: TRACK_ID,
    albumId: ALBUM_ID,
    title: 'Ser Não Ser',
    fullPath: 'premium/ser-nao-ser.mp3',
    previewPath: 'previews/ser-nao-ser.mp3',
    previewKey: null,
    streamKey: 'premium/ser-nao-ser-stream.mp3',
    status: 'PUBLISHED'
  };

  const fakeDb = {
    select() {
      return {
        from(table) {
          return {
            where() {
              return {
                limit() {
                  if (table === schemaFakes.tracks) return Promise.resolve([trackRow]);
                  if (table === schemaFakes.rentals) return Promise.resolve(rentalRows);
                  return Promise.resolve([]);
                }
              };
            }
          };
        }
      };
    }
  };

  injectFake(DB_PATH, { db: fakeDb, DB_CONFIGURED: true, schema: schemaFakes });
  injectFake(SCHEMA_PATH, schemaFakes);

  injectFake(LIB_PATH, {
    getAuthUser: async () => (userId ? { id: userId, email: 'qa@josephmatthos.com.br', role } : null),
    getPlanForUserDetailed: async () => planInfo,
    getRefreshToken: () => refreshToken, // S9: anônimo com refresh_token → 401 AUTH_EXPIRED
    clientIp: () => '203.0.113.9',
    ALLOWED_ORIGINS: new Set(),
    isDbNotConfiguredError: () => false
  });

  injectFake(CACHE_PATH, { checkStreamRateLimit: async () => ({ success: true }) });

  injectFake(STORAGE_PATH, {
    getPublicBaseUrl: () => 'https://cdn.example.com',
    publicBaseUrlEnvValue: () => 'https://cdn.example.com',
    getFullDeliveryUrl: async (key) => ({ url: `https://signed.example.com/${key}?sig=abc` })
  });

  injectFake(GUARD_PATH, {
    runWithGuard: (tag, req, res, fn) => fn()
  });

  delete require.cache[STREAM_PATH];
  return require('../api/stream.js');
}

function makeRes() {
  const res = {
    headers: {},
    statusCode: 0,
    jsonBody: null,
    redirectedTo: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.jsonBody = body; return this; },
    redirect(code, url) { this.redirectedTo = { code, url }; return this; },
    end() { return this; }
  };
  return res;
}

function makeReq(query = {}) {
  return { method: 'GET', headers: {}, query: { trackId: TRACK_ID, ...query } };
}

const PREMIUM_PLAN = { plan: 'premium', degraded: false, reason: 'ok' };
const ANUAL_PLAN = { plan: 'anual', degraded: false, reason: 'ok' };
const FREE_PLAN = { plan: 'free', degraded: false, reason: 'no_row' };

describe('PREV-01 / S8 — nível de áudio decidido pela fonte canônica de plano', () => {
  afterEach(() => {
    [STREAM_PATH, DB_PATH, LIB_PATH, CACHE_PATH, STORAGE_PATH, GUARD_PATH, SCHEMA_PATH]
      .forEach((p) => { delete require.cache[p]; });
  });

  it('premium (plano canônico) → 302 para a URL assinada do áudio completo', async () => {
    const handler = loadStream({ planInfo: PREMIUM_PLAN });
    const res = makeRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(0); // sem erro JSON
    expect(res.redirectedTo).not.toBeNull();
    expect(res.redirectedTo.code).toBe(302);
    expect(res.redirectedTo.url).toContain('premium/ser-nao-ser-stream.mp3');
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('plano anual → 302 para a URL assinada do áudio completo', async () => {
    const handler = loadStream({ planInfo: ANUAL_PLAN });
    const res = makeRes();
    await handler(makeReq(), res);

    expect(res.redirectedTo.url).toContain('premium/ser-nao-ser-stream.mp3');
  });

  it('role ADMIN → áudio completo mesmo com plano free', async () => {
    const handler = loadStream({ planInfo: FREE_PLAN, role: 'ADMIN' });
    const res = makeRes();
    await handler(makeReq(), res);

    expect(res.redirectedTo.url).toContain('premium/ser-nao-ser-stream.mp3');
  });

  it('usuário free sem aluguel → 302 para a prévia no CDN público', async () => {
    const handler = loadStream({ planInfo: FREE_PLAN });
    const res = makeRes();
    await handler(makeReq(), res);

    expect(res.redirectedTo).not.toBeNull();
    expect(res.redirectedTo.url).toBe('https://cdn.example.com/previews/ser-nao-ser.mp3');
  });

  it('anônimo → prévia (portão premium continua fechado)', async () => {
    const handler = loadStream({ planInfo: FREE_PLAN, userId: null });
    const res = makeRes();
    await handler(makeReq(), res);

    expect(res.redirectedTo.url).toBe('https://cdn.example.com/previews/ser-nao-ser.mp3');
  });

  it('S9 — anônimo com refresh_token → 401 AUTH_EXPIRED (player renova e repete)', async () => {
    const handler = loadStream({ planInfo: FREE_PLAN, userId: null, refreshToken: 'rt-qa' });
    const res = makeRes();
    await handler(makeReq(), res);

    expect(res.statusCode).toBe(401);
    expect(res.jsonBody?.error).toBe('AUTH_EXPIRED');
  });

  it('resolução de plano degradou, mas há aluguel ativo da faixa → áudio completo', async () => {
    const handler = loadStream({
      planInfo: { plan: 'free', degraded: true, reason: 'query_error' },
      rentalRows: [{ id: 'rental-1' }]
    });
    const res = makeRes();
    await handler(makeReq(), res);

    expect(res.redirectedTo.url).toContain('premium/ser-nao-ser-stream.mp3');
  });

  it('resolução de plano quebrou (rejeita) e sem aluguel → prévia, fail-closed', async () => {
    const handler = loadStream({ planInfo: null });
    const res = makeRes();
    await handler(makeReq(), res);

    expect(res.redirectedTo.url).toBe('https://cdn.example.com/previews/ser-nao-ser.mp3');
  });

  it('?type=full com premium → 302 áudio completo (pedido explícito autorizado)', async () => {
    const handler = loadStream({ planInfo: PREMIUM_PLAN });
    const res = makeRes();
    await handler(makeReq({ type: 'full' }), res);

    expect(res.redirectedTo.url).toContain('premium/ser-nao-ser-stream.mp3');
  });

  it('?type=full sem acesso → 403 PREMIUM_REQUIRED', async () => {
    const handler = loadStream({ planInfo: FREE_PLAN, userId: null });
    const res = makeRes();
    await handler(makeReq({ type: 'full' }), res);

    expect(res.statusCode).toBe(403);
    expect(res.jsonBody.error).toBe('PREMIUM_REQUIRED');
    expect(res.redirectedTo).toBeNull();
  });

  it('comodidade S7 preservada: redirect nunca é cacheável (prévia e completo)', async () => {
    const fullHandler = loadStream({ planInfo: PREMIUM_PLAN });
    const resFull = makeRes();
    await fullHandler(makeReq(), resFull);
    expect(resFull.headers['cache-control']).toBe('private, no-store');

    const previewHandler = loadStream({ planInfo: FREE_PLAN });
    const resPreview = makeRes();
    await previewHandler(makeReq(), resPreview);
    expect(resPreview.headers['cache-control']).toBe('private, no-store');
  });
});
