#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════
   diagnostico-radio.js — RADIO-01 (06/12/2026, joseph matthos)
   ───────────────────────────────────────────────────────────────────
   PROBLEMA: "A listagem total das músicas do rádio é 336 e diverge do
   total que é 388 áudios completos."

   A fila da rádio NÃO vem direto do banco — passa por portões que
   descartam faixas em silêncio:

     PORTÃO 1  api/public.js  → só status = 'PUBLISHED'
     PORTÃO 2  api/public.js  → só faixas de álbum published = true
                                (faixa órfã, album_id NULL, também cai)
     PORTÃO 3  js/site.js     → (ANTES) descartava faixa sem
                                track_number — CORRIGIDO pelo
                                js/radio-queue.js (RADIO-01)

   Este script diz EXATAMENTE quais faixas caíram em qual portão,
   imprime a contagem que a rádio DEVE mostrar e corrige os dados
   apenas com flags explícitas. NUNCA apaga nada.

   Como rodar (na raiz do projeto, com DATABASE_URL real do Neon):
     node diagnostico-radio.js
     node diagnostico-radio.js --esperado=388
     node diagnostico-radio.js --corrigir-numeros   ← preenche track_number NULL
     node diagnostico-radio.js --publicar-faixas    ← publica rascunhos dentro
                                                      de álbum JÁ publicado
     Combinações: --corrigir-numeros --publicar-faixas --esperado=388

   Segurança de produção:
     · Sem flag, o script é 100% somente leitura (zero UPDATE);
     · --corrigir-numeros só preenche track_number NULL — jamais toca
       num número existente; ordem created_at/id; transação com
       pg_advisory_xact_lock por álbum (mesmo padrão do painel);
     · --publicar-faixas atinge SOMENTE rascunhos dentro de álbum já
       publicado (nunca publica álbum oculto — para isso use
       publicar-catalogo.js, que publica álbuns + faixas).
   ═══════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('fs');
const path = require('path');

// ── 0. ENV (.env.local → .env → process.env) ─────────────────────────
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

// ── Flags ────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const ESPERADO_RAW = String(argv.find((a) => a.startsWith('--esperado=')) || '').split('=')[1] || '';
const ESPERADO = /^\d+$/.test(ESPERADO_RAW) ? parseInt(ESPERADO_RAW, 10) : null;

const MODO_CORRIGIR_NUMEROS = flag('--corrigir-numeros');
const MODO_PUBLICAR_FAIXAS = flag('--publicar-faixas');
const ALGUMA_ESCRITA = MODO_CORRIGIR_NUMEROS || MODO_PUBLICAR_FAIXAS;

let Pool = null;
try { Pool = require('@neondatabase/serverless').Pool; }
catch {
  try { Pool = require(path.join(process.cwd(), 'node_modules', '@neondatabase', 'serverless')).Pool; }
  catch {
    console.error('❌ @neondatabase/serverless não encontrado — rode na raiz do projeto (npm install).');
    process.exit(2);
  }
}

const raw = process.env.DATABASE_URL?.trim();
if (!raw) {
  console.error('❌ DATABASE_URL ausente — informe a connection string do Neon (local: .env.local).');
  process.exit(2);
}

async function main() {
  const pool = new Pool({ connectionString: raw, max: 1, connectionTimeoutMs: 10000 });
  const withTimeout = (p, ms, label) =>
    Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms}ms em ${label}`)), ms))]);
  const q = async (text, params) => (await withTimeout(pool.query(text, params), 15000, text.slice(0, 40))).rows;

  console.log('\n📻 DIAGNÓSTICO DA RÁDIO — por que a fila diverge do total de áudios');
  console.log('════════════════════════════════════════════════════════════════');
  if (!ALGUMA_ESCRITA) console.log('🔒 Modo somente leitura (use --corrigir-numeros / --publicar-faixas para escrever).\n');
  else console.log(`✍️  Modo escrita: ${[MODO_CORRIGIR_NUMEROS && '--corrigir-numeros', MODO_PUBLICAR_FAIXAS && '--publicar-faixas'].filter(Boolean).join(' + ')}\n`);

  // ── 1. Contagens por portão ────────────────────────────────────────
  const d = (await q(`SELECT
    (SELECT COUNT(*)::int FROM tracks)                                                          AS total,
    (SELECT COUNT(*)::int FROM tracks WHERE status = 'PUBLISHED')                               AS published,
    (SELECT COUNT(*)::int FROM tracks t WHERE t.status = 'PUBLISHED'
       AND t.album_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM albums a WHERE a.id = t.album_id AND a.published))             AS visiveis,
    (SELECT COUNT(*)::int FROM tracks WHERE status <> 'PUBLISHED')                              AS rascunho,
    (SELECT COUNT(*)::int FROM tracks t WHERE t.status = 'PUBLISHED' AND t.album_id IS NULL)    AS orfas,
    (SELECT COUNT(*)::int FROM tracks t WHERE t.status = 'PUBLISHED' AND t.album_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM albums a WHERE a.id = t.album_id))                         AS album_inexistente,
    (SELECT COUNT(*)::int FROM tracks t WHERE t.status = 'PUBLISHED' AND t.album_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM albums a WHERE a.id = t.album_id AND NOT a.published))         AS album_oculto,
    (SELECT COUNT(*)::int FROM albums)                                                          AS albuns,
    (SELECT COUNT(*)::int FROM albums WHERE published)                                          AS albuns_publicados,
    (SELECT COUNT(*)::int FROM tracks t WHERE (t.stream_key IS NULL OR t.stream_key = '')
       AND (t.full_path IS NULL OR t.full_path = ''))                                           AS sem_audio`))[0];

  // Campos calculados à parte (mantém o SQL principal legível).
  const extras = (await q(`SELECT
    (SELECT COUNT(*)::int FROM tracks WHERE track_number IS NULL) AS sem_numero,
    (SELECT COUNT(*)::int FROM tracks t WHERE t.track_number IS NULL AND t.status = 'PUBLISHED'
       AND t.album_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM albums a WHERE a.id = t.album_id AND a.published)) AS sem_numero_visiveis`))[0];
  d.sem_numero = extras.sem_numero;
  d.sem_numero_visiveis = extras.sem_numero_visiveis;

  console.log('── 1. CONTAGENS (portões em ordem) ──');
  console.log(`   Faixas no banco (total)................................ ${d.total}${ESPERADO !== null ? `  (esperado: ${ESPERADO}${d.total === ESPERADO ? ' ✅' : ` ❌ diferença de ${ESPERADO - d.total}`})` : ''}`);
  console.log(`   Portão 1 — status PUBLISHED............................ ${d.published}  (descarta ${d.rascunho} rascunho(s))`);
  console.log(`   Portão 2 — dentro de álbum publicado................... ${d.visiveis}  (descarta ${d.orfas} órfã(s) + ${d.album_oculto} em álbum oculto + ${d.album_inexistente} em álbum inexistente)`);
  console.log(`   = FAIXAS QUE A RÁDIO DEVE LISTAR....................... ${d.visiveis}`);
  console.log(`   Álbuns: ${d.albuns} (${d.albuns_publicados} publicados) | Faixas sem track_number: ${d.sem_numero} (${d.sem_numero_visiveis} delas já visíveis)`);
  console.log(`   Faixas SEM áudio associado (sem stream_key e sem full_path): ${d.sem_audio}\n`);

  if (d.visiveis === d.total) {
    console.log('✅ Nenhuma faixa está fora da rádio no servidor — se a fila ainda mostrar menos,');
    console.log('   é cache do navegador/SW: force uma recarga (Ctrl+Shift+R) e confira o build');
    console.log('   2026-12-06.1 em /api/public (campo "build").\n');
  } else {
    console.log(`⚠️  ${d.total - d.visiveis} faixa(s) estão fora da rádio NO SERVIDOR. Detalhe abaixo.\n`);
  }

  // ── 2. Lista NOMINAL das faixas excluídas (com o motivo) ───────────
  const excluidas = await q(`
    SELECT t.id, t.title, t.status, t.track_number, t.album_id,
           a.title AS album_title, a.published AS album_published,
           (t.stream_key IS NULL OR t.stream_key = '') AND (t.full_path IS NULL OR t.full_path = '') AS sem_audio
      FROM tracks t
      LEFT JOIN albums a ON a.id = t.album_id
     WHERE NOT (t.status = 'PUBLISHED' AND t.album_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM albums x WHERE x.id = t.album_id AND x.published))
     ORDER BY a.title NULLS FIRST, t.title`);
  if (excluidas.length) {
    console.log('── 2. FAIXAS FORA DA RÁDIO (motivo por faixa) ──');
    for (const t of excluidas) {
      const motivos = [];
      if (t.status !== 'PUBLISHED') motivos.push(`rascunho (status=${t.status})`);
      if (t.album_id === null) motivos.push('órfã (album_id NULL)');
      else if (t.album_published === null) motivos.push('álbum não existe mais');
      else if (!t.album_published) motivos.push(`álbum oculto ("${t.album_title}")`);
      const extra = t.sem_audio ? ' · SEM ÁUDIO' : '';
      console.log(`   • "${t.title}"${t.track_number === null ? ' [sem nº]' : ` [nº ${t.track_number}]`} — ${motivos.join('; ')}${extra}`);
      console.log(`     id=${t.id}`);
    }
    console.log('');
  } else {
    console.log('── 2. FAIXAS FORA DA RÁDIO ──\n   (nenhuma — todos os portões do servidor estão limpos)\n');
  }

  // ── 3. Faixas sem track_number (o antigo Portão 3 do site) ─────────
  const semNumero = await q(`
    SELECT t.id, t.title, t.album_id, a.title AS album_title,
           (SELECT MAX(x.track_number) FROM tracks x WHERE x.album_id = t.album_id) AS max_n
      FROM tracks t
      LEFT JOIN albums a ON a.id = t.album_id
     WHERE t.track_number IS NULL
     ORDER BY a.title NULLS FIRST, t.created_at, t.id`);
  if (semNumero.length) {
    console.log('── 3. FAIXAS SEM track_number ──');
    console.log('   (o schema não obriga o campo; importações em massa nasceram sem número.');
    console.log('    Com js/radio-queue.js a rádio JÁ as inclui por posição — o --corrigir-numeros');
    console.log('    abaixo apenas regulariza os dados para o painel ficar coerente também.)\n');
    for (const t of semNumero) {
      console.log(`   • "${t.title}" — álbum: ${t.album_title || '(órfã)'} → receberia nº ${t.max_n !== null ? t.max_n + 1 : 1} em diante`);
    }
    console.log('');
  } else {
    console.log('── 3. FAIXAS SEM track_number ──\n   (nenhuma — todas numeradas ✅)\n');
  }

  // ── 4. Escrita: preencher track_number NULL ────────────────────────
  if (MODO_CORRIGIR_NUMEROS) {
    console.log('── 4. CORREÇÃO: preencher track_number NULL ──');
    try {
      const albums = await q(`
        SELECT DISTINCT t.album_id
          FROM tracks t
         WHERE t.track_number IS NULL AND t.album_id IS NOT NULL`);
      let corrigidas = 0;
      for (const { album_id } of albums) {
        const rows = await q(`
          SELECT t.id, t.title
            FROM tracks t
           WHERE t.album_id = $1 AND t.track_number IS NULL
           ORDER BY t.created_at, t.id`, [album_id]);
        await withTimeout(pool.query('BEGIN'), 8000, 'BEGIN');
        try {
          await pool.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [album_id]);
          // MAX recalculado DENTRO da transação (defesa contra escrita concorrente do painel).
          const maxRows = await pool.query(
            `SELECT COALESCE(MAX(track_number), 0)::int AS n FROM tracks WHERE album_id = $1`, [album_id]);
          let next = Number(maxRows.rows[0]?.n || 0);
          for (const r of rows) {
            next += 1;
            await pool.query(
              `UPDATE tracks SET track_number = $1, updated_at = now() WHERE id = $2 AND track_number IS NULL`,
              [next, r.id]);
            console.log(`   ✍️  "${r.title}" → nº ${next}`);
            corrigidas++;
          }
          await pool.query('COMMIT');
        } catch (e) {
          await pool.query('ROLLBACK').catch(() => {});
          throw e;
        }
      }
      console.log(`   Concluído: ${corrigidas} faixa(s) numerada(s). Nenhum número existente foi alterado.\n`);
    } catch (e) {
      console.error(`   ❌ Falhou e nada restou pela metade (transações por álbum): ${e.message}\n`);
    }
  }

  // ── 5. Escrita: publicar rascunhos dentro de álbum publicado ───────
  if (MODO_PUBLICAR_FAIXAS) {
    console.log('── 5. CORREÇÃO: publicar rascunhos em álbum JÁ publicado ──');
    try {
      const before = (await q(`SELECT COUNT(*)::int AS n FROM tracks t
        WHERE t.status <> 'PUBLISHED' AND t.album_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM albums a WHERE a.id = t.album_id AND a.published)`))[0].n;
      if (before === 0) {
        console.log('   Nada a fazer: nenhum rascunho dentro de álbum publicado.\n');
      } else {
        const res = await withTimeout(pool.query(`
          UPDATE tracks SET status = 'PUBLISHED', published = true, updated_at = now()
           WHERE status <> 'PUBLISHED'
             AND album_id IN (SELECT id FROM albums WHERE published = true)`), 20000, 'update tracks');
        console.log(`   ✍️  ${res.rowCount} faixa(s) publicada(s) (de ${before} candidatas).`);
        console.log('   Álbum oculto continua oculto — para publicar álbuns use: node publicar-catalogo.js --fix\n');
      }
    } catch (e) {
      console.error(`   ❌ Falhou: ${e.message}\n`);
    }
  }

  // ── 6. Re-contagem final + veredito ────────────────────────────────
  const f = (await q(`SELECT
    (SELECT COUNT(*)::int FROM tracks) AS total,
    (SELECT COUNT(*)::int FROM tracks t WHERE t.status = 'PUBLISHED'
       AND t.album_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM albums a WHERE a.id = t.album_id AND a.published)) AS visiveis,
    (SELECT COUNT(*)::int FROM tracks WHERE track_number IS NULL) AS sem_numero`))[0];
  console.log('── 6. VEREDITO ──');
  console.log(`   Total no banco: ${f.total} | Rádio deve listar: ${f.visiveis} | Sem track_number: ${f.sem_numero}`);
  if (ESPERADO !== null) {
    if (f.total === ESPERADO && f.visiveis === ESPERADO) {
      console.log(`   ✅ ${ESPERADO}/${ESPERADO} — a rádio passa a listar TODOS os áudios completos.`);
      console.log('      No site: force recarga (Ctrl+Shift+R); a fila do index e a do player.html');
      console.log('      passam a mostrar o número completo (build do site ≥ 2026-12-06.1).');
    } else if (f.total < ESPERADO) {
      console.log(`   ❌ Banco tem ${f.total} faixas, esperado ${ESPERADO} — faltam ${ESPERADO - f.total}.`);
      console.log('      → DATABASE_URL pode apontar para outro banco/branch do Neon (confira o host).');
      console.log('      → Ou áudios nunca foram importados: rode node sync-musicas.js e reimporte.');
    } else {
      console.log(`   ⚠️  Total ok (${f.total}), mas ${f.total - f.visiveis} faixa(s) seguem fora da rádio:`);
      console.log('      → rascunho em álbum NÃO publicado? Publique o álbum: node publicar-catalogo.js --fix');
      console.log('      → órfãs (album_id NULL)? Revincule no painel (Discografia → álbum) ou reimporte.');
      console.log('      → sem áudio (stream_key/full_path vazios)? Rode node sync-musicas.js.');
    }
  } else {
    console.log('   Dica: rode com --esperado=388 para o veredito comparar com o total real de áudios.');
  }

  await pool.end().catch(() => {});
}

main().catch((e) => {
  const parts = [e.message, e.cause?.message].filter(Boolean).join(' — ');
  console.error(`\n❌ Erro: ${parts || e}`);
  console.error('   Confira DATABASE_URL (Neon) e a rede. Nada foi escrito a menos que');
  console.error('   você tenha passado --corrigir-numeros / --publicar-faixas explicitamente.');
  process.exit(1);
});
