#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════
   publicar-catalogo.js — CAT-02 (04/12/2026 — "nenhum álbum encontrado
   no banco")
   ───────────────────────────────────────────────────────────────────
   Diagnostica e, se você quiser, CORRIGE o catálogo invisível do site.

   O site só mostra álbuns com published=true e faixas com
   status='PUBLISHED' (api/public.js). Se os álbuns existirem no banco
   mas estiverem com published=false (restauração de backup, reimport,
   reset de branch no Neon, edição manual), a página principal mostra
   "Nenhum álbum publicado". Este script resolve isso em um comando.

   COMO RODAR (na raiz do projeto, onde fica package.json):
     node publicar-catalogo.js                     → relatório (só leitura)
     node publicar-catalogo.js --fix               → publica álbuns + faixas
     DATABASE_URL="postgresql://..." node publicar-catalogo.js --fix

   • Lê DATABASE_URL de .env.local / .env se existirem.
   • Sem --fix NADA é escrito no banco (100% somente leitura).
   • Com --fix: UPDATE cirúrgico e idempotente — nunca apaga nem cria
     registros; apenas muda published/status. Pode ser rodado quantas
     vezes quiser sem efeito colateral.
   • Aceita URL do Neon (neon.tech) OU qualquer PostgreSQL padrão.
   ═══════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('fs');
const path = require('path');

// ── Carrega .env.local / .env (mesma lógica do diagnostico-banco.js) ──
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

const FIX = process.argv.includes('--fix');
const raw = process.env.DATABASE_URL?.trim();

console.log('════════════════════════════════════════════════════');
console.log('  CATÁLOGO — diagnóstico' + (FIX ? ' + reparo (--fix)' : ' (somente leitura)'));
console.log('════════════════════════════════════════════════════\n');

if (!raw) {
  console.error('❌ DATABASE_URL não configurada.');
  console.log('   → Local:  DATABASE_URL="postgresql://usuario:senha@host.neon.tech/banco?sslmode=require" node publicar-catalogo.js --fix');
  console.log('   → Ou crie .env.local na raiz com a connection string do painel Neon.');
  console.log('   → Vercel: Settings → Environment Variables → DATABASE_URL.');
  process.exit(2);
}

let host = '?';
try { host = new URL(raw).hostname; } catch { /* validado abaixo */ }
if (host === '?' || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) {
  console.error('❌ DATABASE_URL inválida — use o formato postgresql://usuario:senha@host/banco?sslmode=require');
  process.exit(2);
}

// ── Camada de consulta: neon HTTP ou Pool WebSocket, conforme a URL ──
let q; // q(text) → Promise<rows>
(async () => {
  const mod = require('@neondatabase/serverless');
  try {
    const fn = mod.neon(raw);          // valida host Neon
    q = async (text) => fn(text, []);
    console.log(`→ Modo: Neon HTTP | host: ${host}`);
  } catch {
    // URL não é de host Neon → driver WebSocket padrão (qualquer PostgreSQL)
    try { mod.neonConfig.webSocketConstructor = require('ws'); } catch { /* ws pode faltar */ }
    const pool = new mod.Pool({ connectionString: raw, max: 1, connectionTimeoutMillis: 15000 });
    q = async (text) => (await pool.query(text)).rows;
    console.log(`→ Modo: PostgreSQL (Pool) | host: ${host}`);
  }
  await main().catch(async (e) => {
    console.error(`❌ erro inesperado: ${e.message}`);
    process.exit(2);
  });
})();

function withTimeout(p, ms, label) {
  return Promise.race([p, new Promise((_, rej) =>
    setTimeout(() => rej(new Error(`timeout ${ms}ms em ${label}`)), ms))]);
}

async function main() {
  // ── 1. Conexão ─────────────────────────────────────────────
  console.log('→ Testando conexão ...');
  try {
    await withTimeout(q('SELECT 1'), 15000, 'SELECT 1');
    console.log('✅ Conexão estabelecida.\n');
  } catch (e) {
    console.error(`❌ Falha na conexão: ${e.message}`);
    if (/ENOTFOUND|getaddrinfo|timeout/i.test(e.message)) {
      console.log('   → Host inalcançável: URL errada, banco pausado (Neon acorda no 1º acesso) ou rede bloqueando.');
    }
    if (/password authentication failed|28P01/i.test(e.message)) {
      console.log('   → Senha incorreta: copie a connection string completa do painel Neon.');
    }
    process.exit(2);
  }

  // ── 2. Estrutura ───────────────────────────────────────────
  try {
    await withTimeout(q('SELECT 1 FROM albums LIMIT 1'), 12000, 'tabela albums');
  } catch (e) {
    if (/relation .* does not exist|42P01/i.test(e.message)) {
      console.error('❌ Tabela "albums" não existe — as migrações nunca foram aplicadas neste banco.');
      console.log('   → Aplique: psql "$DATABASE_URL" -f drizzle/0006_baseline.sql (e as demais em drizzle/).');
      console.log('   → Ou o DATABASE_URL aponta para um banco DIFERENTE do de produção (confira o host no painel Neon).');
      process.exit(1);
    }
    throw e;
  }

  // ── 3. Estado atual do catálogo ────────────────────────────
  const [c] = await withTimeout(q(`
    SELECT
      (SELECT COUNT(*)::int FROM albums)                            AS albuns_total,
      (SELECT COUNT(*)::int FROM albums WHERE published)            AS albuns_publicados,
      (SELECT COUNT(*)::int FROM tracks)                            AS faixas_total,
      (SELECT COUNT(*)::int FROM tracks WHERE status = 'PUBLISHED') AS faixas_publicadas,
      (SELECT COUNT(*)::int FROM plans)                             AS planos,
      (SELECT COUNT(*)::int FROM rental_products)                   AS produtos_aluguel,
      (SELECT COUNT(*)::int FROM site_content)                      AS conteudo_site,
      (SELECT COUNT(*)::int FROM users)                             AS usuarios
  `), 15000, 'contagens');

  console.log('── ESTADO DO BANCO ──────────────────────────────');
  console.log(`   Álbuns:            ${c.albuns_total}  (publicados: ${c.albuns_publicados})`);
  console.log(`   Faixas:            ${c.faixas_total}  (status PUBLISHED: ${c.faixas_publicadas})`);
  console.log(`   Planos:            ${c.planos}`);
  console.log(`   Produtos aluguel:  ${c.produtos_aluguel}`);
  console.log(`   Conteúdo do site:  ${c.conteudo_site} linha(s)`);
  console.log(`   Usuários:          ${c.usuarios}\n`);

  // ── 4. Listagem dos álbuns ─────────────────────────────────
  const albums = await withTimeout(q(`
    SELECT a.title,
           a.published,
           (SELECT COUNT(*)::int FROM tracks t WHERE t.album_id = a.id) AS faixas,
           (SELECT COUNT(*)::int FROM tracks t WHERE t.album_id = a.id AND t.status = 'PUBLISHED') AS faixas_publicadas
    FROM albums a
    ORDER BY a.sort_order, a.created_at
    LIMIT 60
  `), 15000, 'lista de álbuns');

  if (albums.length === 0) {
    console.log('❌ VEREDITO: a tabela "albums" está VAZIA — não há o que publicar.');
    console.log('   O catálogo foi perdido neste banco. Caminhos possíveis:');
    console.log('   a) O DATABASE_URL aponta para outro banco/branch do Neon → confira o host no painel Neon e restaure a URL correta na Vercel.');
    console.log('   b) O banco foi resetado → restaure o backup (Neon → Branches/Restore) ou reimporte via painel admin / painel administrativo (aba Uploads).');
    process.exit(1);
  }

  console.log('── ÁLBUNS ───────────────────────────────────────');
  for (const a of albums) {
    const pub = a.published ? '✅ publicado' : '⛔ oculto (published=false)';
    console.log(`   • ${String(a.title).slice(0, 42).padEnd(42)} ${pub}  (${a.faixas} faixas, ${a.faixas_publicadas} publicadas)`);
  }
  console.log('');

  // ── 5. Veredito ────────────────────────────────────────────
  const ocultos = albums.filter(a => !a.published).length;
  const faixasOcultas = c.faixas_total - c.faixas_publicadas;

  if (c.albuns_publicados > 0 && ocultos === 0 && faixasOcultas === 0) {
    console.log('✅ VEREDITO: todos os álbuns e faixas já estão publicados.');
    console.log('   Se o site ainda mostra "Nenhum álbum", o problema é OUTRO:');
    console.log('   → redeploy da Vercel com o código mais recente; ou /api/public com erro (veja Runtime Logs).');
    console.log('   → Cache: aguarde ~1 min (micro-cache 45s + navegador 15s) ou hard reload (Ctrl+F5).');
    process.exit(0);
  }

  console.log(`⚠️  VEREDITO: ${ocultos} álbum(ns) e ${faixasOcultas} faixa(s) estão ocultos (published=false / status DRAFT).`);
  console.log('   É exatamente por isso que o site mostra "Nenhum álbum".\n');

  if (!FIX) {
    console.log('── PRÓXIMO PASSO ────────────────────────────────');
    console.log('   Rode com reparo para publicar TUDO de uma vez:');
    console.log('   node publicar-catalogo.js --fix\n');
    process.exit(1);
  }

  // ── 6. REPARO (--fix) ──────────────────────────────────────
  console.log('── APLICANDO REPARO (--fix) ─────────────────────');

  const updAlbums = await withTimeout(q(`
    UPDATE albums SET published = true, updated_at = now()
    WHERE published = false
    RETURNING id
  `), 20000, 'update albums');
  console.log(`✅ Álbuns publicados agora:  ${updAlbums.length}`);

  const updTracks = await withTimeout(q(`
    UPDATE tracks SET status = 'PUBLISHED', published = true, updated_at = now()
    WHERE status <> 'PUBLISHED'
      AND album_id IN (SELECT id FROM albums WHERE published = true)
    RETURNING id
  `), 20000, 'update tracks');
  console.log(`✅ Faixas publicadas agora:  ${updTracks.length}`);

  // ── 7. Estado final ────────────────────────────────────────
  const [f] = await q(`
    SELECT
      (SELECT COUNT(*)::int FROM albums WHERE published)            AS albuns_publicados,
      (SELECT COUNT(*)::int FROM albums)                            AS albuns_total,
      (SELECT COUNT(*)::int FROM tracks WHERE status = 'PUBLISHED') AS faixas_publicadas,
      (SELECT COUNT(*)::int FROM tracks)                            AS faixas_total
  `);
  console.log('\n── ESTADO FINAL ─────────────────────────────────');
  console.log(`   Álbuns publicados: ${f.albuns_publicados}/${f.albuns_total}`);
  console.log(`   Faixas publicadas: ${f.faixas_publicadas}/${f.faixas_total}`);

  if (f.albuns_publicados === 0) {
    console.log('\n⚠️  Nenhum álbum ficou publicado — verifique o relatório acima.');
    process.exit(1);
  }

  console.log('\n🎉 REPARO CONCLUÍDO.');
  console.log('   1) Aguarde ~1 minuto (micro-cache do catálogo expira em 45s);');
  console.log('   2) Recarregue o site com cache limpo (Ctrl+F5 / hard reload);');
  console.log('   3) Se ainda não aparecer, faça redeploy na Vercel para garantir que');
  console.log('      o /api/public em produção é a versão mais recente.');
  process.exit(0);
}
