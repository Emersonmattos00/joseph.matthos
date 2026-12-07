#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════
   backfill-r2-paths.js — backfill de caminhos de áudio (auditoria 29/11)
   ───────────────────────────────────────────────────────────────────
   O QUE FAZ: lista os objetos REAIS do bucket R2 e corrige, na tabela
   tracks, os caminhos que o painel usa:
     • preview_path  → prévia pública (servida via CDN, prefixo previews/)
     • full_path     → áudio completo (premium/<álbum>/<faixa>.mp3,
                       entregue por /api/stream com URL assinada)
     • stream_key    → chave legada com PRECEDÊNCIA sobre full_path;
                       é limpa quando aponta para objeto inexistente
     • preview_key   → legada; migrada para preview_path e então limpa

   Como roda (na raiz do projeto):
     node backfill-r2-paths.js            # RELATÓRIO (não altera nada)
     node backfill-r2-paths.js --apply    # aplica as correções no banco

   Envs necessárias (as mesmas do app, de .env.local / Vercel):
     DATABASE_URL, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
     R2_PRIVATE_BUCKET (áudio premium) e R2_PUBLIC_BUCKET (prévias/CDN).
   Teste offline (sem R2): --fixture objetos.json  ( [{"Key":"previews/x.mp3","Size":1}, ...] )
   ═══════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs');
const path = require('path');

// ── env ───────────────────────────────────────────────────────────────
for (const f of ['.env.local', '.env']) {
  const p = path.join(process.cwd(), f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  break;
}
const APPLY = process.argv.includes('--apply');
const FIXTURE = (() => { const i = process.argv.indexOf('--fixture'); return i > -1 ? process.argv[i + 1] : null; })();

const norm = (s) => String(s || '').toLowerCase().replace(/-+/g, '');

// ── conexão com o banco (mesma lib do app) ────────────────────────────
let Pool = null;
try { Pool = require('@neondatabase/serverless').Pool; }
catch { try { Pool = require(path.join(process.cwd(), 'node_modules', '@neondatabase', 'serverless')).Pool; } catch {} }
if (!Pool) { console.error('❌ @neondatabase/serverless não encontrado — rode na raiz do projeto.'); process.exit(2); }
const raw = (process.env.DATABASE_URL || '').trim();
if (!raw) { console.error('❌ DATABASE_URL não configurada (.env.local ou ambiente).'); process.exit(2); }

// ── listagem de objetos R2 ────────────────────────────────────────────
async function listBucket(s3, bucket) {
  const { ListObjectsV2Command } = require('@aws-sdk/client-s3');
  const out = new Map(); let token;
  do {
    const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token, MaxKeys: 1000 }));
    for (const o of r.Contents || []) out.set(o.Key, o.Size || 0);
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
  return out;
}

async function loadObjects() {
  if (FIXTURE) {
    const arr = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
    const all = new Map(arr.map(o => [o.Key, o.Size || 0]));
    console.log(`ℹ️  fixture: ${all.size} objetos (sem chamada ao R2)`);
    return { priv: all, pub: all };
  }
  const { S3Client } = (() => {
    try { return require('@aws-sdk/client-s3'); }
    catch { return require(path.join(process.cwd(), 'node_modules', '@aws-sdk', 'client-s3')); }
  })();
  const acct = (process.env.R2_ACCOUNT_ID || '').trim();
  const id = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secret = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const privB = (process.env.R2_PRIVATE_BUCKET || process.env.R2_PUBLIC_BUCKET || process.env.R2_PUBLIC_BUCKET || '').trim();
  const pubB = (process.env.R2_PUBLIC_BUCKET || privB).trim();
  const faltam = [['R2_ACCOUNT_ID', acct], ['R2_ACCESS_KEY_ID', id], ['R2_SECRET_ACCESS_KEY', secret], ['R2_PRIVATE_BUCKET (ou R2_PUBLIC_BUCKET)', privB]].filter(([n, v]) => !v);
  if (faltam.length) { console.error('❌ Envs ausentes:', faltam.map(([n]) => n).join(', '), '— copie-as da Vercel para o .env.local ou use --fixture.'); process.exit(2); }
  const s3 = new S3Client({ region: 'auto', endpoint: `https://${acct}.r2.cloudflarestorage.com`, credentials: { accessKeyId: id, secretAccessKey: secret } });
  console.log(`ℹ️  listando R2: privado="${privB}" público="${pubB}"…`);
  const priv = await listBucket(s3, privB);
  const pub = privB === pubB ? priv : await listBucket(s3, pubB);
  console.log(`ℹ️  objetos encontrados: ${priv.size} no privado, ${pub.size} no público`);
  return { priv, pub };
}

// ── casamento faixa ↔ objetos ─────────────────────────────────────────
function main() { /* placeholder p/ assinatura async */ }

async function run() {
  const { priv, pub } = await loadObjects();

  // índices por prefixo
  const previews = [...pub.keys()].filter(k => k.startsWith('previews/') && /\.(mp3|m4a|ogg|wav)$/i.test(k));
  const premiumByFolder = new Map(); // folder(relativo) -> Set(keys)
  for (const k of priv.keys()) {
    if (!k.startsWith('premium/')) continue;
    const seg = k.split('/');
    if (seg.length < 3) continue;
    const folder = seg[1];
    if (!premiumByFolder.has(folder)) premiumByFolder.set(folder, new Set());
    premiumByFolder.get(folder).add(k);
  }
  const folderByNorm = new Map([...premiumByFolder.keys()].map(f => [norm(f), f]));
  const premiumAll = [...priv.keys()].filter(k => k.startsWith('premium/'));
  const previewExact = new Map(previews.map(k => [norm(k.slice('previews/'.length).replace(/\.[^.]+$/, '')), k]));
  const premiumExactByTrack = new Map(premiumAll.map(k => [norm(k.split('/').pop().replace(/\.[^.]+$/, '')), k]));

  const pool = new Pool({ connectionString: raw, max: 1 });
  const q = (t, p) => pool.query(t, p);
  const tracks = (await q(`SELECT t.id, t.title, t.slug, t.stream_key, t.full_path, t.preview_path, t.preview_key,
      a.slug AS album_slug
    FROM tracks t LEFT JOIN albums a ON a.id = t.album_id ORDER BY t.title`)).rows;

  console.log(`\n═══ RELATÓRIO ${APPLY ? 'E APLICAÇÃO' : '(dry-run — nada é alterado; use --apply)'} ═══`);
  const counts = { OK: 0, SET: 0, REPONTADO: 0, LIMPO: 0, SUGESTAO: 0, SEM_CANDIDATO: 0 };
  const plan = [];

  for (const t of tracks) {
    const slug = t.slug || norm(t.title);
    const line = { track: t, preview: null, full: null, clearStream: false, clearPreviewKey: false, notes: [] };

    // ── prévia: precisa existir no bucket PÚBLICO (CDN)
    const pvAtual = t.preview_path || t.preview_key;
    const pvValida = pvAtual && pub.has(pvAtual);
    if (pvValida && t.preview_path) { line.preview = 'KEEP'; }
    else if (pvValida && !t.preview_path && t.preview_key) {
      line.preview = t.preview_key; line.clearPreviewKey = true;
      line.notes.push('migrado de preview_key (legado) para preview_path');
    }
    else {
      const cand = previewExact.get(norm(slug));
      if (cand) {
        line.preview = cand; if (t.preview_key === pvAtual && !t.preview_path) line.clearPreviewKey = true;
        line.notes.push(pvAtual ? `troca "${pvAtual}" (inexistente)` : 'definido');
      } else {
        const variante = previews.filter(k => norm(k.slice('previews/'.length).replace(/\.[^.]+$/, '')).startsWith(norm(slug).slice(0, 8)))
          .sort((a, b) => a.length - b.length)[0];
        if (variante) { line.preview = variante; line.notes.push(`variante sugerida (conferir no painel): ${variante}`); }
        else line.preview = pvAtual ? 'STALE' : 'NENHUM';
      }
    }

    // ── áudio completo: precisa existir no bucket PRIVADO (assinado)
    const fullAtual = t.stream_key || t.full_path;
    const fullValida = fullAtual && priv.has(fullAtual);
    const albumFolder = t.album_slug ? folderByNorm.get(norm(t.album_slug)) : null;
    if (fullValida && (t.stream_key ? t.stream_key : t.full_path) === fullAtual) {
      line.full = 'KEEP';
      if (t.stream_key && priv.has(t.stream_key)) { /* stream_key válido tem precedência */ }
    } else {
      let cand = null, nota = '';
      if (albumFolder) { const k = `premium/${albumFolder}/${slug}.mp3`; if (priv.has(k)) cand = k; }
      if (!cand && albumFolder) {
        const dentro = [...premiumByFolder.get(albumFolder)].find(k => norm(k.split('/').pop().replace(/\.[^.]+$/, '')) === norm(slug));
        if (dentro) { cand = dentro; nota = ' (extensão diferente)'; }
      }
      if (!cand) { const k = premiumExactByTrack.get(norm(slug)); if (k) { cand = k; if (!albumFolder) nota = ' (álbum sem pasta correspondente)'; else nota = ' (pasta de OUTRO álbum — conferir slug do álbum)'; } }
      if (cand) { line.full = cand + nota; line.clearStream = !!t.stream_key; line.notes.push(t.stream_key ? `limpa stream_key "${t.stream_key}" (inexistente)` : (fullAtual ? `troca "${fullAtual}" (inexistente)` : 'definido')); }
      else {
        const variante = albumFolder ? [...premiumByFolder.get(albumFolder)].filter(k => norm(k.split('/').pop().replace(/\.[^.]+$/, '')).startsWith(norm(slug).slice(0, 8)))[0] : null;
        if (variante) { line.full = variante; line.notes.push('variante sugerida (conferir no painel)'); }
        else { line.full = fullAtual ? 'STALE' : 'NENHUM'; if (fullAtual) line.clearStream = !!t.stream_key; }
      }
    }

    // ── classificação principal da linha
    let cls;
    if (line.full === 'NENHUM' || line.preview === 'NENHUM') cls = 'SEM_CANDIDATO';
    else if (line.full === 'STALE' || line.preview === 'STALE') cls = 'SEM_CANDIDATO';
    else if ((typeof line.full === 'string' && line.full.startsWith('premium/')) || (typeof line.preview === 'string' && line.preview.startsWith('previews/'))) {
      const sugestao = line.notes.some(n => n.includes('variante'));
      cls = sugestao ? 'SUGESTAO' : (fullValida || pvValida ? 'REPONTADO' : 'SET');
    } else cls = 'OK';
    if (line.preview === 'STALE' && typeof line.full === 'string' && line.full.startsWith('premium/')) cls = 'REPONTADO'; // full resolvido, só preview faltando → ainda precisa de upload da prévia
    counts[cls]++;

    const cur = (v) => v ? `"${v}"` : '—';
    console.log(`\n• ${t.title}  [álbum: ${t.album_slug || '—'}]  → ${cls}`);
    console.log(`   prévia: atual ${cur(t.preview_path)} → ${typeof line.preview === 'string' ? line.preview : line.preview}`);
    console.log(`   completo: atual ${cur(t.stream_key || t.full_path)} → ${line.full}`);
    if (line.notes.length) console.log('   notas: ' + line.notes.join('; '));
    plan.push({ ...line, cls });
  }

  console.log(`\nResumo: ${counts.OK} ok | ${counts.SET} a definir | ${counts.REPONTADO} repontados | ${counts.LIMPO} limpos | ${counts.SUGESTAO} sugestões a conferir | ${counts.SEM_CANDIDATO} SEM áudio no R2 (upload necessário)`);

  if (!APPLY) { console.log('\n(Dry-run concluído. Revise acima e rode com --apply para gravar.)'); await pool.end(); return; }

  console.log('\n═══ APLICANDO ═══');
  let aplicados = 0;
  for (const p of plan) {
    const t = p.track;
    if (p.cls === 'SUGESTAO') continue; // variantes ambíguas: conferir e aplicar manualmente no painel
    const newPv = (typeof p.preview === 'string' && p.preview.startsWith('previews/')) ? p.preview : null;
    const newFull = (typeof p.full === 'string' && p.full.startsWith('premium/')) ? p.full : null;
    const keepPv = (p.preview === 'KEEP' || (p.clearPreviewKey && typeof p.preview === 'string')) ? (t.preview_path || p.preview) : newPv;
    const keepFull = p.full === 'KEEP' ? (t.full_path || t.stream_key) : newFull;
    const fullSemMudanca = keepFull === t.full_path || (!!t.stream_key && !p.clearStream && keepFull == null);
    if (keepPv === t.preview_path && fullSemMudanca && !p.clearStream && !p.clearPreviewKey) continue;
    await q(`UPDATE tracks SET preview_path = $1, full_path = $2,
        stream_key = CASE WHEN $3 THEN NULL ELSE stream_key END,
        preview_key = CASE WHEN $4 THEN NULL ELSE preview_key END,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $5`, [keepPv, keepFull, p.clearStream, p.clearPreviewKey, t.id]);
    aplicados++;
    console.log(`✓ ${t.title}: preview_path=${keepPv ? '"' + keepPv + '"' : 'NULL'} full_path=${keepFull ? '"' + keepFull + '"' : 'NULL'}${p.clearStream ? ' stream_key=NULL' : ''}${p.clearPreviewKey ? ' preview_key=NULL' : ''}`);
  }
  console.log(`\n${aplicados} faixa(s) atualizada(s).`);
  console.log('Depois: recarregue o painel (F5) — os botões ▶ Testar passam a usar os caminhos corrigidos.');
  await pool.end();
}

run().catch(e => { console.error('❌ erro:', e.message); process.exit(1); });
