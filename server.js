'use strict';

const express = require('express');
const path = require('path');

if (process.env.NODE_ENV !== 'production') {
  require('dotenv').config({ path: '.env.local' });
}

// ENV-01 (auditoria 06/12/2026): relatório completo da configuração no boot.
// Ausência NUNCA derruba o servidor (filosofia DB-01) — só diagnostica.
require('./api/_boot-check').runBootCheck();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

app.disable('x-powered-by');

// ─── Segurança HTTP (AUDIT 06/12/2026 — herda as políticas do antigo
//     vercel.json, agora aplicadas no próprio Express, porque o Render
//     não lê configuração de headers de arquivo algum) ───────────────
// CSP calibrada para a plataforma: AdSense (após consentimento LGPD),
// Google Fonts, Mercado Pago (checkout), mídia do Cloudflare R2 (incl.
// URLs assinadas S3, r2.dev e o Worker cdn.josephmatthos.com.br).
// Sem Supabase, sem Vercel e sem Backblaze B2 — arquitetura única Render+R2.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://pagead2.googlesyndication.com https://*.adtrafficquality.google https://*.googlesyndication.com https://*.google.com https://*.doubleclick.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
  "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com",
  "img-src 'self' data: blob: https://*.r2.dev https://*.r2.cloudflarestorage.com https://cdn.josephmatthos.com.br https://josephmatthos-cdn.emerson-mattos00.workers.dev https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.gstatic.com https://*.adtrafficquality.google",
  "media-src 'self' blob: https://*.r2.dev https://*.r2.cloudflarestorage.com https://cdn.josephmatthos.com.br https://josephmatthos-cdn.emerson-mattos00.workers.dev https://josephmatthos.onrender.com https://*.onrender.com",
  "connect-src 'self' https://*.r2.dev https://api.mercadopago.com https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.adtrafficquality.google https://fonts.googleapis.com https://fonts.gstatic.com https://cdn.josephmatthos.com.br https://josephmatthos-cdn.emerson-mattos00.workers.dev https://josephmatthos.onrender.com",
  "frame-src https://*.mercadopago.com https://*.mercadolibre.com https://googleads.g.doubleclick.net https://*.googlesyndication.com https://*.google.com https://*.adtrafficquality.google",
  "worker-src 'self' blob:",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  'upgrade-insecure-requests'
].join('; ');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Proteção contra clickjacking (duas camadas independentes).
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), usb=(), payment=(self), interest-cohort=()');
  if (IS_PROD) {
    // HSTS: só em produção (em dev http://localhost quebraria o site).
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  }
  next();
});

// Limites de requisição.
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({
  extended: true,
  limit: '100kb',
  parameterLimit: 1000
}));

// ─── Whitelist de caminhos públicos ─────────────────────────
function isPublicPath(urlPath) {
  const normalized = path.posix.normalize(
    '/' + String(urlPath).replace(/\\/g, '/').replace(/^\/+/, '')
  );

  if (
    normalized === '/' ||
    [
      '/index.html',
      '/player.html',
      '/offline.html',
      '/politica-privacidade.html',
      '/termos-uso.html',
      '/sw.js',
      // AUDIT 07/12/2026: arquivos de raiz essenciais estavam 404 —
      // /robots.txt e /sitemap.xml (SEO) e /ads.txt (verificação do
      // AdSense exige o arquivo em https://dominio/ads.txt). Sem isso
      // o Googlebot e o AdSense não viam os arquivos que existem em
      // public/. Servidos no cache padrão (no-store não faz sentido
      // para arquivos estáticos de texto).
      '/robots.txt',
      '/sitemap.xml',
      '/ads.txt',
      // AUDIT 15/12/2026: manifest.json era referenciado por index.html e
      // player.html mas não estava na whitelist — 404 quebrava a instalação
      // PWA (adicionar à tela inicial) no deploy Node/Render.
      '/manifest.json'
    ].includes(normalized)
  ) {
    return true;
  }

  return (
    normalized.startsWith('/assets/') ||
    normalized.startsWith('/css/') ||
    normalized.startsWith('/js/')
  );
}

// ─── Estáticos com whitelist ────────────────────────────────
// AUDIT-28/11: servir de public/ — antes usava __dirname (raiz do repo),
// e em deploy Node/Render TODAS as páginas/estáticos davam 404.
const PUBLIC_DIR = path.join(__dirname, 'public');
const staticMiddleware = express.static(PUBLIC_DIR, {
  extensions: ['html'],
  index: 'index.html',
  dotfiles: 'deny',
  fallthrough: true,
  // Cache calibrado (herda a política do antigo vercel.json):
  //  - CSS/JS: 5 min (revisões chegam rápido; SW + ?v= garantem frescor)
  //  - imagens/áudio estático: 1 dia
  //  - HTML/SW: SEM cache (o SW cuida do network-first/offline)
  setHeaders(res, filePath) {
    const normalized = '/' + path.relative(PUBLIC_DIR, filePath).split(path.sep).join('/');
    if (normalized === '/sw.js' || normalized.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
      return;
    }
    if (normalized.startsWith('/css/') || normalized.startsWith('/js/')) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
  }
});

app.use((req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method)) return next();
  if (!isPublicPath(req.path)) return next();
  return staticMiddleware(req, res, next);
});

// ─── APIs ──────────────────────────────────────────────────
// AUDIT 06/12/2026: "health" entrou na lista — o módulo existia mas nunca
// era montado (404 em /api/health). Além de diagnóstico pelo navegador,
// é o healthCheckPath do render.yaml: sem ele o Render consideraria o
// serviço indisponível e reiniciaria em loop.
const apiFiles = ['health', 'public', 'auth', 'stream', 'payments', 'admin'];

for (const name of apiFiles) {
  try {
    const handler = require(path.join(__dirname, 'api', `${name}.js`));

    if (typeof handler !== 'function') {
      throw new TypeError(`A API "${name}" não exporta uma função válida.`);
    }

    app.all(`/api/${name}`, async (req, res) => {
      try {
        await handler(req, res);
      } catch (error) {
        console.error(`[API ${name}] Erro não tratado:`, error);
        if (!res.headersSent) {
          res.status(500).json({ ok: false, error: 'Erro interno do servidor.' });
        } else if (!res.writableEnded) {
          res.destroy();
        }
      }
    });

    console.log(`API carregada: /api/${name}`);
  } catch (error) {
    console.error(`Falha ao carregar API "${name}":`, error);
    // RESILIÊNCIA (12/12): antes, qualquer API que falhasse ao carregar em
    // produção derrubava o servidor inteiro — o site saía do ar por completo
    // (páginas estáticas, CSS, JS) e o service worker do navegador passava a
    // exibir uma versão antiga em cache. Agora o servidor continua de pé:
    // o endpoint afetado responde 503 JSON e o restante do site funciona.
    const failedAt = new Date().toISOString();
    app.all(`/api/${name}`, (req, res) => {
      console.error(`[API ${name}] Chamada ignorada — módulo falhou ao carregar em ${failedAt}.`);
      res.status(503).json({ ok: false, error: 'Serviço temporariamente indisponível.' });
    });
  }
}

// ─── API inexistente ───────────────────────────────────────
app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: 'Endpoint não encontrado.' });
});

// ─── Fallback do site ──────────────────────────────────────
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  if (!isPublicPath(req.path) && req.path !== '/') {
    return res.status(404).send('Página não encontrada.');
  }
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'), (error) => {
    if (error && !res.headersSent) next(error);
  });
});

// ─── Tratamento de erros do Express ────────────────────────
app.use((error, req, res, next) => {
  console.error('[SERVER] Erro:', error);
  if (res.headersSent) return next(error);
  res.status(error.status || 500).json({ ok: false, error: 'Erro interno do servidor.' });
});

// ─── Start ─────────────────────────────────────────────────
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor iniciado na porta ${PORT}`);
});

// ─── Encerramento controlado (server + pool) ───────────────
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`Recebido ${signal}. Encerrando servidor...`);

  // Timeout de segurança: força saída após 10s
  const forceExit = setTimeout(() => {
    console.error('[SERVER] Timeout de shutdown, forçando saída.');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  // 1) Para de aceitar novas requisições
  await new Promise((resolve) => {
    server.close((error) => {
      if (error) {
        console.error('[SERVER] Erro ao encerrar servidor:', error);
        process.exitCode = 1;
      }
      resolve();
    });
  });

  // 2) Encerra pool do Neon (idempotente)
  try {
    const { closeDatabase } = require('./api/_db');
    await closeDatabase();
  } catch (err) {
    console.error('[SERVER] Erro ao encerrar pool:', err.message);
  }

  clearTimeout(forceExit);
  console.log('[SERVER] Encerrado.');
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
