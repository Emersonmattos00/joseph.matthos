'use strict';

/* ============================================================
   api/public.js — Catálogo Público (Versão Final — Encerrada)
   ------------------------------------------------------------
   - safeColor() rejeita entradas > 30 chars (sem truncar)
   - ipv4FromMappedIpv6() valida cada octeto com isIP
   - normalizeLyrics() aceita letras sem timestamp (modo texto)
   - audioPath: 'ready' preservado (player usa /api/stream)
   ============================================================ */

const { sendJson } = require('./_lib');
// DB-01 (04/12/2026): importa o estado de configuração do banco para responder
// 503 JSON claro quando DATABASE_URL estiver ausente/inválida no ambiente.
const { db, eq, and, asc, desc, inArray, DB_CONFIGURED } = require('./_db');
// CAT-05 (05/12/2026): describeError monta a cadeia real da causa (Drizzle →
// pg) para o log E para o campo `detail` do 500 — diagnóstico pelo navegador.
const { runWithGuard, describeError } = require('./_runtime-guard');
const { isIP } = require('node:net');
const schema = require('./_db').schema;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validUuid(v) { return typeof v === 'string' && UUID_RE.test(v); }

/* ─── Helpers ────────────────────────────────────────────── */

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toFiniteNumber(v) {
  if (typeof v !== 'number' && !(typeof v === 'string' && v.trim() !== '')) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function safeString(v, max = 500) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, max);
}

function safeColor(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s || s.length > 30) return '';

  if (/^#[0-9a-f]{3}$/i.test(s)) return s;
  if (/^#[0-9a-f]{6}$/i.test(s)) return s;
  if (/^#[0-9a-f]{8}$/i.test(s)) return s;

  const rgb = s.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
  if (rgb) {
    const [r, g, b] = rgb.slice(1).map(Number);
    return r <= 255 && g <= 255 && b <= 255 ? s : '';
  }

  const rgba = s.match(/^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0|1|0?\.\d+)\s*\)$/i);
  if (rgba) {
    const [r, g, b, a] = rgba.slice(1).map(Number);
    return r <= 255 && g <= 255 && b <= 255 && a <= 1 ? s : '';
  }

  return '';
}

/* ─── IP / URL ───────────────────────────────────────────── */

function stripBrackets(hostname) {
  return String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
}

function ipv4FromMappedIpv6(raw) {
  if (!raw.startsWith('::ffff:')) return null;
  const suffix = raw.slice(7);

  let result = null;

  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(suffix)) {
    result = suffix;
  } else {
    const hex = suffix.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hex) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      result = [
        (hi >> 8) & 255,
        hi & 255,
        (lo >> 8) & 255,
        lo & 255
      ].join('.');
    }
  }

  return result && isIP(result) === 4 ? result : null;
}

function isPrivateHost(hostname) {
  const raw = stripBrackets(hostname);
  if (!raw) return true;

  if (raw === 'localhost' || raw.endsWith('.localhost')) return true;

  const mapped = ipv4FromMappedIpv6(raw);
  if (mapped) return isPrivateHost(mapped);

  if (isIP(raw) === 4) {
    const m = raw.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return true;
    const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (a === 0) return true;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 198 && b >= 18 && b <= 19) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 255) return true;
    if (a >= 224) return true;
    return false;
  }

  if (isIP(raw) === 6) {
    if (raw === '::' || raw === '::1') return true;
    if (raw.startsWith('fc') || raw.startsWith('fd')) return true;
    if (raw.startsWith('fe8') || raw.startsWith('fe9') || raw.startsWith('fea') || raw.startsWith('feb')) return true;
    if (raw.startsWith('fec') || raw.startsWith('fed') || raw.startsWith('fee') || raw.startsWith('fef')) return true;
    if (raw.startsWith('ff')) return true;
    return false;
  }

  return false;
}

function safeUrl(v, max = 500) {
  if (typeof v !== 'string') return '';
  const value = v.trim();
  if (!value || value.length > max) return '';
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    if (!url.hostname || url.username || url.password) return '';
    if (isPrivateHost(url.hostname)) return '';
    const normalized = url.href;
    return normalized.length <= max ? normalized : '';
  } catch {
    return '';
  }
}

function safeInt(v, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = toFiniteNumber(v);
  return n !== null && Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

/* ─── Projeções ──────────────────────────────────────────── */

function albumFields() {
  return {
    id: schema.albums.id,
    title: schema.albums.title,
    slug: schema.albums.slug,
    coverUrl: schema.albums.coverUrl,
    year: schema.albums.year,
    type: schema.albums.type,
    description: schema.albums.description,
    sortOrder: schema.albums.sortOrder,
    artist: schema.albums.artist
  };
}

function trackFields() {
  return {
    id: schema.tracks.id,
    albumId: schema.tracks.albumId,
    title: schema.tracks.title,
    trackNumber: schema.tracks.trackNumber,
    durationSeconds: schema.tracks.durationSeconds,
    locked: schema.tracks.locked
  };
}

/* ─── Sanitizadores ──────────────────────────────────────── */

function sanitizeBranding(b) {
  if (!isPlainRecord(b)) return {};
  return {
    nameParts: isPlainRecord(b.nameParts) ? {
      first: safeString(b.nameParts.first, 60),
      accent: safeString(b.nameParts.accent, 60)
    } : { first: '', accent: '' },
    footer: safeString(b.footer, 300),
    bgImage: safeUrl(b.bgImage, 1000),
    meta: isPlainRecord(b.meta) ? {
      title: safeString(b.meta.title, 200),
      description: safeString(b.meta.description, 300)
    } : { title: '', description: '' }
  };
}

function sanitizeHero(h) {
  if (!isPlainRecord(h)) return {};
  return {
    title: safeString(h.title, 200),
    subtitle: safeString(h.subtitle, 500),
    primaryBtn: isPlainRecord(h.primaryBtn) ? {
      text: safeString(h.primaryBtn.text, 60),
      link: safeUrl(h.primaryBtn.link, 500)
    } : { text: '', link: '' },
    secondaryBtn: isPlainRecord(h.secondaryBtn) ? {
      text: safeString(h.secondaryBtn.text, 60)
    } : { text: '' }
  };
}

function sanitizeSobre(s) {
  if (!isPlainRecord(s)) return {};
  return {
    title: safeString(s.title, 200),
    subtitle: safeString(s.subtitle, 300),
    paragraphs: safeString(s.paragraphs, 10000),
    quote: safeString(s.quote, 300),
    image: safeUrl(s.image, 1000)
  };
}

function sanitizeFilosofia(f) {
  if (!isPlainRecord(f)) return {};
  const frases = Array.isArray(f.frases)
    ? f.frases.slice(0, 500)
        .filter(x => isPlainRecord(x))
        .map(x => ({
          text: safeString(x.text, 500),
          author: safeString(x.author, 120)
        }))
        .filter(x => x.text)
    : [];
  return {
    title: safeString(f.title, 200),
    subtitle: safeString(f.subtitle, 300),
    frases
  };
}

function sanitizeDiscografia(d) {
  if (!isPlainRecord(d)) return {};
  return {
    title: safeString(d.title, 200),
    subtitle: safeString(d.subtitle, 300)
  };
}

function sanitizePlanosVisuais(p) {
  if (!isPlainRecord(p)) return {};
  const plans = Array.isArray(p.plans)
    ? p.plans.slice(0, 10)
        .filter(x => isPlainRecord(x))
        .map(x => ({
          id: safeString(x.id, 40),
          name: safeString(x.name, 80),
          desc: safeString(x.desc, 300),
          badge: safeString(x.badge, 40),
          cta: safeString(x.cta, 60),
          suffix: safeString(x.suffix, 20),
          featured: x.featured === true,
          disabled: x.disabled === true,
          features: Array.isArray(x.features)
            ? x.features.slice(0, 30)
                .filter(f => isPlainRecord(f))
                .map(f => ({ text: safeString(f.text, 160), ok: f.ok !== false }))
            : []
        }))
        .filter(x => x.id && x.name)
    : [];
  return {
    title: safeString(p.title, 200),
    subtitle: safeString(p.subtitle, 300),
    plans
  };
}

function sanitizeSocials(raw) {
  if (!Array.isArray(raw)) return [];
  const valid = new Set(['spotify','youtube','amazon','facebook','tiktok','apple','audiomack','deezer','soundcloud','instagram','x']);
  return raw.slice(0, 20)
    .filter(s => isPlainRecord(s) && typeof s.network === 'string' && valid.has(s.network))
    .map(s => ({
      network: s.network,
      label: safeString(s.label, 80),
      url: safeUrl(s.url, 500)
    }))
    .filter(s => s.url);
}

function sanitizeContato(c) {
  if (!isPlainRecord(c)) return {};
  return {
    title: safeString(c.title, 200),
    subtitle: safeString(c.subtitle, 300),
    heading: safeString(c.heading, 200),
    description: safeString(c.description, 500),
    socials: sanitizeSocials(c.socials)
  };
}

function sanitizePlaylists(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 100)
    .filter(p => isPlainRecord(p))
    .map(p => {
      const cover = safeString(p.cover, 500).trim();
      return {
        id: safeString(p.id, 80),
        title: safeString(p.title, 120),
        description: safeString(p.description, 300),
        cover: /^https?:\/\//i.test(cover) ? safeUrl(cover, 500) : (safeString(cover, 10) || '♪'),
        tracks: Array.isArray(p.tracks)
          ? p.tracks.slice(0, 500)
              .filter(t =>
                (typeof t === 'string' && t.trim() !== '') ||
                (typeof t === 'number' && Number.isSafeInteger(t))
              )
              .map(String)
          : []
      };
    })
    .filter(p => p.id.trim() && p.title.trim());
}

function sanitizeAparencia(a) {
  if (!isPlainRecord(a)) return {};
  return {
    bg: safeColor(a.bg),
    accent: safeColor(a.accent),
    text: safeColor(a.text),
    accentDark: safeColor(a.accentDark),
    border: safeColor(a.border)
  };
}

function sanitizeRentalPlansVisual(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 50)
    .filter(p => isPlainRecord(p))
    .map(p => {
      const days = safeInt(p.days, 0, 365) ?? 0;
      const hours = safeInt(p.hours, 0, 23) ?? 0;
      if (days * 24 + hours <= 0) return null;

      const priceCents = safeInt(p.priceCents, 1);
      if (priceCents === null) return null;

      const currency = (safeString(p.currency, 3) || 'BRL').toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) return null;

      return {
        id: safeString(p.id, 80),
        label: safeString(p.label, 120),
        days,
        hours,
        priceCents,
        price: priceCents / 100,
        currency,
        available: p.available !== false
      };
    })
    .filter(p => p && p.id && p.label);
}

function filterPublicContent(data) {
  if (!isPlainRecord(data)) return {};
  return {
    branding: sanitizeBranding(data.branding),
    hero: sanitizeHero(data.hero),
    sobre: sanitizeSobre(data.sobre),
    filosofia: sanitizeFilosofia(data.filosofia),
    discografia: sanitizeDiscografia(data.discografia),
    planos: sanitizePlanosVisuais(data.planos),
    contato: sanitizeContato(data.contato),
    playlists: sanitizePlaylists(data.playlists),
    aparencia: sanitizeAparencia(data.aparencia),
    rentalPlans: sanitizeRentalPlansVisual(data.rentalPlans)
  };
}

/* ─── Letras (aceita com ou sem timestamp) ───────────────── */

const MAX_LYRIC_TIME = 3600;

function normalizeTime(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim() !== '')) {
    return null;
  }
  const time = Number(value);
  if (!Number.isFinite(time) || time < 0 || time > MAX_LYRIC_TIME) return null;
  return time;
}

function normalizeLyrics(raw) {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try { return normalizeLyrics(JSON.parse(trimmed)); } catch { /* cai no modo texto */ }
    }
    // Modo texto: cada linha vira um item com time=null (frontend decide)
    return trimmed.split('\n')
      .map(l => l.trim())
      .filter(Boolean)
      .slice(0, 500)
      .map(text => ({ time: null, text: safeString(text, 500) }));
  }

  if (Array.isArray(raw)) {
    return raw.slice(0, 500)
      .filter(l => isPlainRecord(l))
      .map(l => ({
        time: normalizeTime(l.time),
        text: safeString(l.text, 500)
      }))
      .filter(l => l.text); // aceita time null (letra sem timestamp)
  }

  if (isPlainRecord(raw)) {
    if (Array.isArray(raw.lines)) return normalizeLyrics(raw.lines);
    if (Array.isArray(raw.verses)) return normalizeLyrics(raw.verses);
    if (typeof raw.text === 'string') return normalizeLyrics(raw.text);
  }
  return [];
}

/* ─── Planos ─────────────────────────────────────────────── */

const VALID_INTERVAL_UNITS = new Set(['day', 'month', 'year']);

function normalizePlan(raw) {
  if (!isPlainRecord(raw)) return null;
  if (!validUuid(raw.id)) return null;

  const name = safeString(raw.name, 120).trim();
  const currency = (safeString(raw.currency, 3) || '').toUpperCase();
  const intervalUnit = safeString(raw.intervalUnit, 20).toLowerCase();
  const priceCents = toFiniteNumber(raw.priceCents);
  const intervalCount = toFiniteNumber(raw.intervalCount);

  if (!name) return null;
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  if (!VALID_INTERVAL_UNITS.has(intervalUnit)) return null;
  if (priceCents === null || !Number.isSafeInteger(priceCents) || priceCents <= 0) return null;
  if (intervalCount === null || !Number.isSafeInteger(intervalCount) || intervalCount < 1) return null;

  return { id: raw.id, name, priceCents, currency, intervalUnit, intervalCount };
}

/* ─── Consultas ──────────────────────────────────────────── */

async function getAlbumsPublic() {
  return db.select(albumFields()).from(schema.albums)
    .where(eq(schema.albums.published, true))
    .orderBy(asc(schema.albums.sortOrder), desc(schema.albums.createdAt), asc(schema.albums.id));
}

async function getTracksPublic(albumIds) {
  if (!Array.isArray(albumIds) || albumIds.length === 0) return [];
  const rows = await db.select({ ...trackFields(), streamKey: schema.tracks.streamKey })
    .from(schema.tracks)
    .where(and(
      inArray(schema.tracks.albumId, albumIds),
      eq(schema.tracks.status, 'PUBLISHED')
    ))
    .orderBy(
      asc(schema.tracks.albumId),
      asc(schema.tracks.trackNumber),
      asc(schema.tracks.createdAt),
      asc(schema.tracks.id)
    );
  // RAD-01 (06/12/2026 — "rádio só com áudio completo"): expõe APENAS o
  // booleano — a chave interna do R2 nunca sai da API. O player usa este
  // flag para não colocar na fila da rádio faixas que só têm prévia.
  return rows.map(({ streamKey, ...t }) => ({ ...t, hasFullAudio: Boolean(streamKey) }));
}

/* ─── Handler ────────────────────────────────────────────── */

// PERF (04/12/2026 — "delays na página principal"): este endpoint era o
// principal gargalo do site. Antes, CADA visita ao site disparava 5 consultas
// SERIAIS ao Neon (banco remoto) e a resposta era no-store — o navegador
// não guardava nada e a página ficava em branco até a última query voltar.
// Agora:
//   1. Consultas independentes rodam em paralelo (2 ondas em vez de 5 esperas);
//   2. Payload do catálogo fica em micro-cache em memória por 45s — instância
//      quente responde em ~1ms sem tocar no banco;
//   3. Resposta usa Cache-Control público curto (stale-while-revalidate),
//      permitindo reuso seguro pelo navegador/CDN.
// Dados são 100% públicos (sem dado de usuário), por isso cache curto é seguro;
// mudanças do painel aparecem para os visitantes em no máx. 45s + 60s de SWR.
const CATALOG_CACHE_TTL_MS = 45_000;
let catalogCache = { data: null, expiresAt: 0 };
let catalogGenerating = null;

const __apiHandler = async (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  // DB-01: sem DATABASE_URL configurada, responde 503 JSON com código
  // diagnosticável (visível em /api/health) em vez de estourar erro 500
  // genérico / FUNCTION_INVOCATION_FAILED.
  if (!DB_CONFIGURED) {
    console.error('[public] DATABASE_URL não configurada neste ambiente.');
    return sendJson(res, 503, { ok: false, error: 'DATABASE_NOT_CONFIGURED' });
  }

  const trackId = req.query?.track;
  const albumId = req.query?.album;

  if (trackId && albumId) return sendJson(res, 400, { ok: false, error: 'INVALID_QUERY' });

  // RAD-01 v3 (06/12/2026 — deploy parcial em produção): fila da rádio
  // montada NO SERVIDOR — só faixas PUBLISHED com áudio completo
  // (stream_key no R2). É a fonte de verdade do player (aba rádio) e
  // resolve de vez o caso "front novo + API velha": sem este ramo o
  // catálogo antigo não projeta hasFullAudio e a rádio morre com fila
  // vazia. Também evita baixar o catálogo inteiro (~700KB em produção)
  // para embaralhar ~10KB de fila. A chave interna do R2 NUNCA sai aqui.
  // RAD-02 (auditoria completíssima 06/12/2026 — consistência com o
  // catálogo): a fila respeita o MESMO portão do /api/public — faixa
  // publicada DENTRO de álbum publicado (faixa de álbum oculto ou órfã,
  // album_id NULL, não entra). E a capa só sai de álbum publicado.
  // RAD-03 (16/12/2026 — "rádio somente com os áudios da pasta premium/ do
  // R2"): além de streamKey presente, a chave PRECISA começar com premium/ —
  // é a pasta do áudio completo. Faixa com stream_key em outro formato
  // (legado/importado) fica FORA da rádio: a fila passa a ser literalmente
  // só o conteúdo da pasta premium/. É fonte de verdade server-side — os
  // frontends não precisam confiar em flags.
  if (req.query?.radio === '1') {
    try {
      const { isNotNull, like } = require('drizzle-orm');
      const publishedAlbums = await db.select({ id: schema.albums.id, coverUrl: schema.albums.coverUrl })
        .from(schema.albums)
        .where(eq(schema.albums.published, true));
      const publishedIds = publishedAlbums.map((a) => a.id).filter(Boolean);
      let rows = [];
      if (publishedIds.length) {
        rows = await db.select({
          id: schema.tracks.id,
          albumId: schema.tracks.albumId,
          title: schema.tracks.title,
          trackNumber: schema.tracks.trackNumber
        }).from(schema.tracks)
          .where(and(
            eq(schema.tracks.status, 'PUBLISHED'),
            isNotNull(schema.tracks.streamKey),
            like(schema.tracks.streamKey, 'premium/%'),
            inArray(schema.tracks.albumId, publishedIds)
          ))
          .orderBy(asc(schema.tracks.albumId), asc(schema.tracks.trackNumber), asc(schema.tracks.id))
          .limit(3000);
      }
      const covers = {};
      for (const al of publishedAlbums) {
        if (al?.id) covers[al.id] = al.coverUrl || '';
      }
      return sendJson(res, 200, {
        ok: true,
        build: '2026-12-06.2',
        radioTracks: rows,
        covers,
        total: rows.length
      });
    } catch (err) {
      console.error('[public] radio=1 falhou:', describeError(err));
      return sendJson(res, 503, { ok: false, error: 'RADIO_QUEUE_UNAVAILABLE' });
    }
  }

  try {
    if (trackId) {
      if (!validUuid(trackId)) return sendJson(res, 400, { ok: false, error: 'INVALID_TRACK_ID' });

      const [track] = await db.select({
        ...trackFields(),
        lyrics: schema.tracks.lyrics,
        streamKey: schema.tracks.streamKey,
        previewKey: schema.tracks.previewKey
      }).from(schema.tracks)
        .where(and(eq(schema.tracks.id, trackId), eq(schema.tracks.status, 'PUBLISHED')))
        .limit(1);

      if (!track) return sendJson(res, 404, { ok: false, error: 'TRACK_NOT_FOUND' });

      // PERF: álbum e tracklist são independentes entre si — rodam em paralelo.
      const [albumResult, albumTracksResult] = await Promise.all([
        db.select(albumFields()).from(schema.albums)
          .where(and(eq(schema.albums.id, track.albumId), eq(schema.albums.published, true)))
          .limit(1),
        getTracksPublic([track.albumId])
      ]);

      const album = albumResult[0];
      if (!album) return sendJson(res, 404, { ok: false, error: 'ALBUM_NOT_FOUND' });
      const albumTracks = albumTracksResult;

      const hasAudio = Boolean(track.streamKey || track.previewKey);

      return sendJson(res, 200, {
        ok: true,
        id: track.id,
        albumId: track.albumId,
        title: track.title,
        artist: album.artist || 'Joseph Matthos',
        albumTitle: album.title,
        coverUrl: album.coverUrl,
        trackNumber: track.trackNumber,
        durationSeconds: track.durationSeconds,
        locked: track.locked,
        audioPath: hasAudio ? 'ready' : '',
        lyrics: normalizeLyrics(track.lyrics),
        albumTracks
      });
    }

    if (albumId) {
      if (!validUuid(albumId)) return sendJson(res, 400, { ok: false, error: 'INVALID_ALBUM_ID' });

      const [album] = await db.select(albumFields()).from(schema.albums)
        .where(and(eq(schema.albums.id, albumId), eq(schema.albums.published, true)))
        .limit(1);

      if (!album) return sendJson(res, 404, { ok: false, error: 'ALBUM_NOT_FOUND' });

      const tracks = await getTracksPublic([album.id]);
      return sendJson(res, 200, { ok: true, album, tracks });
    }

    // ── Catálogo completo (GET /api/public sem parâmetros) ──
    // PERF: micro-cache em memória com single-flight (evita "stampede" de
    // consultas idênticas simultâneas na mesma instância).
    const now = Date.now();
    if (catalogCache.data && now < catalogCache.expiresAt) {
      return sendJson(res, 200, catalogCache.data);
    }
    if (catalogGenerating) {
      return sendJson(res, 200, await catalogGenerating);
    }

    catalogGenerating = (async () => {
      // Onda 1 — consultas totalmente independentes em paralelo:
      // álbuns, conteúdo editorial, planos de assinatura e produtos de aluguel.
      // (Antes: 5 awaits SERIAIS = latência somada a cada round-trip do Neon.)
      // CAT-03 (04/12/2026): TODAS as consultas têm catch próprio — uma queda
      // transitória do Neon (cold start, drop de WebSocket) não pode mais derrubar
      // o catálogo inteiro com 500; o payload sai com flags de erro e o front
      // decide entre snapshot local e aviso de indisponibilidade.
      const albumsPromise = getAlbumsPublic()
        .catch((err) => {
          console.error('[public] Falha ao buscar álbuns:', err.message);
          return { __albumsError: true };
        });
      const contentPromise = db.select({ data: schema.siteContent.data })
        .from(schema.siteContent).where(eq(schema.siteContent.key, 'default')).limit(1)
        .catch((err) => {
          console.warn('[public] site_content indisponível:', err.message);
          return [];
        });
      const plansPromise = db.select({
        id: schema.plans.id,
        name: schema.plans.name,
        priceCents: schema.plans.priceCents,
        currency: schema.plans.currency,
        intervalUnit: schema.plans.intervalUnit,
        intervalCount: schema.plans.intervalCount
      }).from(schema.plans)
        .where(eq(schema.plans.active, true))
        .orderBy(asc(schema.plans.priceCents), asc(schema.plans.createdAt), asc(schema.plans.id))
        .catch((err) => {
          console.error('[public] Falha ao buscar planos:', err.message);
          return { __plansError: true };
        });
      const rentalsPromise = db.select({
        id: schema.rentalProducts.id,
        trackId: schema.rentalProducts.trackId,
        albumId: schema.rentalProducts.albumId,
        name: schema.rentalProducts.name,
        durationHours: schema.rentalProducts.durationHours,
        priceCents: schema.rentalProducts.priceCents,
        currency: schema.rentalProducts.currency
      }).from(schema.rentalProducts)
        .where(eq(schema.rentalProducts.active, true))
        .orderBy(
          asc(schema.rentalProducts.sortOrder),
          asc(schema.rentalProducts.durationHours),
          asc(schema.rentalProducts.id)
        )
        .catch((err) => {
          console.error('[public] Falha ao buscar aluguéis:', err.message);
          return { __rentalsError: true };
        });

      // CAT-05 (05/12/2026 — CORREÇÃO DA CAUSA RAIZ do "não está acessando o
      // banco de dados"): a variável era desestruturada como `productsRaw`,
      // mas usada abaixo como `rentalsRaw` — ReferenceError EM TODA requisição
      // de catálogo, mesmo com o banco íntegro. O catch externo respondia
      // 500 CATALOG_UNAVAILABLE ("Catálogo temporariamente indisponível"),
      // enquanto /api/health seguia OK — por isso o diagnóstico confundia.
      // Encontrado com harness local (scripts/test-public-handler.js):
      // até o cenário "tudo OK" quebrava com `rentalsRaw is not defined`.
      const [albumsRaw, contentRows, plansRaw, rentalsRaw] =
        await Promise.all([albumsPromise, contentPromise, plansPromise, rentalsPromise]);

      const albumsError = Boolean(albumsRaw && albumsRaw.__albumsError);
      const albums = albumsError ? [] : albumsRaw;

      // BUG-FIX (04/12/2026 — "ainda não mostra os álbuns"): albumIds era
      // declarado DENTRO do if (!albumsError) mas era usado mais abaixo no
      // processamento dos produtos de aluguel. Quando a consulta de álbuns
      // falhava e a de aluguéis succeedia, isso lançava ReferenceError e o
      // endpoint respondia 500 — exatamente o "Catálogo temporariamente
      // indisponível" que o usuário via. Agora é sempre calculado (albums
      // já é [] em caso de erro, então é seguro).
      const albumIds = albums.map(a => a.id);

      // Onda 2 — faixas dependem dos albumIds (a única dependência real).
      // CAT-03: falha transitória aqui não derruba o catálogo — retorna vazio
      // com flag, e os álbuns (capa/título) continuam visíveis no site.
      let tracks = [];
      let tracksError = false;
      if (!albumsError) {
        try {
          const raw = await getTracksPublic(albumIds);
          // CAT-05: saneia o result set — linha nula/não-objeto é descartada
          // na fonte (byAlbum e Set de validação de aluguéis dependem disso).
          tracks = Array.isArray(raw) ? raw.filter(t => t && typeof t === 'object') : [];
        } catch (err) {
          console.error('[public] Falha ao buscar faixas:', err.message);
          tracksError = true;
        }
      }

      const byAlbum = new Map();
      // CAT-05: linha nula/inválida no result set é ignorada (não quebra o loop).
      for (const t of tracks) {
        if (!t || typeof t !== 'object' || !t.albumId) continue;
        if (!byAlbum.has(t.albumId)) byAlbum.set(t.albumId, []);
        byAlbum.get(t.albumId).push(t);
      }
      const albumsWithTracks = albums.map(a => ({ ...a, tracks: byAlbum.get(a.id) || [] }));

      let content = {};
      // CAT-05: transformação blindada — dado editorial malformado degrada
      // para {} (layout usa defaults) em vez de derrubar o catálogo com 500.
      if (contentRows[0] && contentRows[0].data) {
        try {
          content = filterPublicContent(contentRows[0].data);
        } catch (err) {
          console.error('[public] Conteúdo editorial malformado (ignorado):', err.message);
        }
      }

      let plans = [];
      let plansError = false;
      if (plansRaw && plansRaw.__plansError) {
        plansError = true;
      } else if (Array.isArray(plansRaw)) {
        try {
          plans = plansRaw.map(normalizePlan).filter(Boolean);
        } catch (err) {
          console.error('[public] Planos malformados (sinalizados):', err.message);
          plans = [];
          plansError = true;
        }
      }

      let rentalPlans = [];
      let rentalsError = false;
      if (rentalsRaw && rentalsRaw.__rentalsError) {
        rentalsError = true;
      } else if (Array.isArray(rentalsRaw)) {
        const validTracks = new Set(tracks.map(t => t.id));
        const validAlbums = new Set(albumIds);

        // CAT-05: mapeamento blindado — produto de aluguel malformado é
        // descartado (com flag) em vez de quebrar o catálogo inteiro.
        try {
          rentalPlans = rentalsRaw
            .filter(p => {
              const hasT = Boolean(p.trackId);
              const hasA = Boolean(p.albumId);
              if (hasT === hasA) return false;
              return hasT ? validTracks.has(p.trackId) : validAlbums.has(p.albumId);
            })
            .map(p => {
              if (!validUuid(p.id)) return null;
              const name = safeString(p.name, 120).trim();
              const currency = (safeString(p.currency, 3) || 'BRL').toUpperCase();
              const hours = toFiniteNumber(p.durationHours);
              const cents = toFiniteNumber(p.priceCents);

              if (!name) return null;
              if (!/^[A-Z]{3}$/.test(currency)) return null;
              if (hours === null || !Number.isSafeInteger(hours) || hours <= 0) return null;
              if (cents === null || !Number.isSafeInteger(cents) || cents <= 0) return null;

              return {
                id: p.id, label: name,
                days: Math.floor(hours / 24), hours: hours % 24,
                durationHours: hours, price: cents / 100, priceCents: cents,
                currency, available: true,
                trackId: p.trackId || null, albumId: p.albumId || null
              };
            })
            .filter(Boolean);
        } catch (err) {
          console.error('[public] Aluguéis malformados (sinalizados):', err.message);
          rentalPlans = [];
          rentalsError = true;
        }
      }

      return {
        ok: true,
        // CAT-05: carimbo de build — ao abrir /api/public no navegador é
        // possível confirmar qual versão do backend está no ar.
        build: '2026-12-06.2',
        // RADIO-01 (06/12/2026 — "rádio lista 336 × discografia tem 388"):
        // contagens no próprio payload — abrir /api/public mostra na hora
        // quantos álbuns/faixas o site está recebendo. Diferença contra o
        // total real do banco = conteúdo fora dos portões (rascunho, álbum
        // oculto, órfã) — relatório completo em diagnostico-radio.js.
        counts: {
          albums: albumsWithTracks.length,
          tracks: tracks.length
        },
        content,
        albums: albumsWithTracks,
        tracks,
        plans,
        rentalPlans,
        plansError: plansError || albumsError,
        rentalsError: rentalsError || albumsError,
        albumsError,
        tracksError
      };
    })();

    try {
      const payload = await catalogGenerating;
      // CAT-03: payload com qualquer erro NÃO entra no micro-cache — se o
      // Neon cair por 2s, ninguém fica 45s preso em um catálogo vazio.
      if (!payload.albumsError && !payload.tracksError && !payload.plansError && !payload.rentalsError) {
        catalogCache.data = payload;
        catalogCache.expiresAt = Date.now() + CATALOG_CACHE_TTL_MS;
      }
      return sendJson(res, 200, payload);
    } finally {
      catalogGenerating = null;
    }

  } catch (err) {
    // CAT-05: o 500 agora carrega o motivo real (sanitizado — nunca expõe
    // DATABASE_URL/credenciais). Abrir /api/public no navegador mostra a
    // causa exata sem precisar dos Runtime Logs da Vercel.
    const detail = describeError(err);
    console.error('[public] Erro crítico:', detail);
    return sendJson(res, 500, {
      ok: false,
      error: 'CATALOG_UNAVAILABLE',
      detail: detail.slice(0, 600),
      build: '2026-12-06.2'
    });
  }
};

// RG-01: guarda de runtime — exceção/rejeição de topo nunca derruba a função
// serverless com FUNCTION_INVOCATION_FAILED; loga o erro real e responde JSON 500.
module.exports = async (req, res) => runWithGuard('public', req, res, () => __apiHandler(req, res));
// Chamado por api/admin.js após mutações do painel (cache de 45s do catálogo).
module.exports.__clearCatalogCache = () => { catalogCache.data = null; catalogCache.expiresAt = 0; };
