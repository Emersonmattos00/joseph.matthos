'use strict';
/* ============================================================
   scripts/test-serverless-cold-start.js — Simula a Vercel
   ------------------------------------------------------------
   Invoca cada api/*.js como a Vercel faz (req/res mínimos,
   zero env / envs fake) e valida que a resposta SEMPRE é JSON
   (nunca crash sem resposta, nunca HTML de erro).
   Uso: node scripts/test-serverless-cold-start.js
   ============================================================ */

const scenarios = [
  { name: 'ZERO-ENV (produção sem variáveis)', env: { NODE_ENV: 'production' } },
  { name: 'ENVS-FAKE (produção com variáveis)', env: {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://u:p@ep-test-pooler.region.aws.neon.tech/neondb?sslmode=require',
    JWT_SECRET: 'x'.repeat(40),
    ADMIN_USER: 'admin',
    ADMIN_PASSWORD_HASH: 'x'.repeat(40),
    ADMIN_SESSION_SECRET: 'y'.repeat(40),
    AUDIT_HASH_SECRET: 'z'.repeat(40),
    R2_ACCOUNT_ID: 'acc', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's',
    R2_PUBLIC_BUCKET: 'pub', R2_PRIVATE_BUCKET: 'priv',
    STORAGE_PUBLIC_BASE_URL: 'https://cdn.josephmatthos.com.br',
  } },
];

const CASES = [
  ['api/health.js',   { method: 'GET',  url: '/api/health' }],
  ['api/public.js',   { method: 'GET',  url: '/api/public' }],
  ['api/auth.js',     { method: 'GET',  url: '/api/auth?action=me' }],
  ['api/auth.js',     { method: 'POST', url: '/api/auth?action=login' }],
  ['api/admin.js',    { method: 'GET',  url: '/api/admin?action=session' }],
  ['api/payments.js', { method: 'GET',  url: '/api/payments?type=manage' }],
  ['api/stream.js',   { method: 'GET',  url: '/api/stream?trackId=00000000-0000-4000-8000-000000000000' }],
];

function makeReqRes(method, url) {
  const u = new URL('https://x' + url);
  const req = {
    method,
    url,
    headers: { host: 'josephmatthos.vercel.app', 'x-forwarded-host': 'josephmatthos.vercel.app' },
    query: Object.fromEntries(u.searchParams),
    cookies: {},
    on: () => {},
  };
  const res = {
    statusCode: 0, headers: {}, body: '',
    // Helpers express-like que a Vercel injeta no ServerResponse (docs:
    // vercel.com/docs/functions/runtimes/node-js — response.status/.json/.send)
    status(code) { this.statusCode = code; return this; },
    json(obj) {
      this.setHeader('Content-Type', 'application/json; charset=utf-8');
      this.end(JSON.stringify(obj));
      return this;
    },
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = String(v); },
    getHeader(k) { return this.headers[String(k).toLowerCase()]; },
    removeHeader(k) { delete this.headers[String(k).toLowerCase()]; },
    end(chunk) { if (chunk) this.body += String(chunk); this.finished = true; },
    write(chunk) { this.body += String(chunk); return true; },
    writeHead(code, hdrs) { this.statusCode = code; Object.assign(this.headers, hdrs || {}); this.finished = true; },
  };
  return { req, res };
}

async function invoke(path, method, url, env) {
  // fresh module registry por cenário (cold start real)
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, env);
  jestReset();
  const mod = require('../' + path);
  const { req, res } = makeReqRes(method, url);
  await mod(req, res);
  return { status: res.statusCode, body: res.body, type: res.headers['content-type'] || '' };
}

function jestReset() {
  // limpa apenas os módulos de api/ para simular instância nova
  const mods = Object.keys(require.cache).filter((m) => m.includes('/api/') || m.includes('/src/'));
  for (const m of mods) delete require.cache[m];
}

(async () => {
  let pass = 0, fail = 0;
  for (const sc of scenarios) {
    for (const [file, { method, url }] of CASES) {
      const label = `${sc.name} · ${file} ${method} ${url}`;
      try {
        const { status, body, type } = await invoke(file, method, url, sc.env);
        const isJson = type.includes('application/json');
        let parsed = null;
        try { parsed = JSON.parse(body); } catch {}
        if (status > 0 && isJson && parsed && typeof parsed === 'object') {
          console.log(`✅ ${label} → ${status} JSON ok=${parsed.ok}`);
          pass++;
        } else {
          console.log(`❌ ${label} → ${status} type=${type} body=${body.slice(0, 80)}`);
          fail++;
        }
      } catch (err) {
        console.log(`❌ ${label} → CRASH: ${err.message}`);
        fail++;
      }
    }
  }
  console.log(`\nResultado: ${pass} ok, ${fail} falhas`);
  process.exit(fail ? 1 : 0);
})();
