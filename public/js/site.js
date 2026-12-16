/* ============================================================
   SITE.JS — Joseph Matthos (v28 FINAL AUDITADO)
   ------------------------------------------------------------
   Correções aplicadas:
   - isPremium() retorna booleano padronizado
   - findTrackByIndex() prioriza UUID e evita conversões ambíguas
   - collectAllTracks() retorna trackId, albumId, trackIndex
   - loadPublicData() verifica response.ok e limpa estado em falha
   - resolvePlaylistTracks() aceita UUID, albumId:trackIndex e objetos
   - openPlaylistPlayer() passa a playlist via URL
   - setQueue/getQueue da rádio preservam trackId
   - loadUser() distingue não autenticado de falha do servidor
   ============================================================ */

import {
  DEFAULT_CONTENT,
  SOCIAL_LABELS,
  RENTAL_PLANS_FALLBACK,
  SUBSCRIPTION_PLAN_METADATA
} from './config.js';

import {
  esc,
  sanitizeHtml,
  safeMediaUrl,
  safeExternalUrl,
  formatPrice,
  formatTime,
  debounce,
  isProductionMode,
  toast,
  clone
} from './utils.js';

import {
  initRadio,
  openRadioModal,
  onRadioTrackEnded,
  syncRadioOnTrackChange,
  isRadioActive,
  resetRadio
} from './radio.js';

// RADIO-01 (06/12/2026): coletor canônico da fila da rádio — regra única,
// testável (tests/radio-queue.test.js). Faixa sem track_number NÃO é mais
// descartada: recebe a posição na tracklist do álbum. Corrige a divergência
// "rádio lista 336 × discografia tem 388 áudios completos".
import { collectRadioTracks } from './radio-queue.js';

// ─────────────────────────────────────────────────────────────
// ESTADO GLOBAL
// ─────────────────────────────────────────────────────────────
export const SITE = {
  content: null,
  albums: [],
  tracks: {},
  plans: {},
  rentalPlans: [],
  albumRentalPlans: [],
  user: null,
  rentals: [],
  viewMode: 'cards',
  filter: 'all',
  expandedAlbumId: null,
  shopSearch: '',
  artistTab: 'lancamentos',
  // NAV-01: navegação da discografia (busca, ordenação e modo de visão).
  disco: { view: 'carousel', sort: 'recentes', q: '' }
};

// ─────────────────────────────────────────────────────────────
// HELPER: Resolve faixas do álbum a partir de SITE.tracks
// ─────────────────────────────────────────────────────────────
function resolveAlbumTracks(album) {
  if (!album) return [];
  if (Array.isArray(album.tracks) && album.tracks.length > 0) {
    return album.tracks;
  }
  // M-3 (auditoria 03/12/2026): SITE.tracks indexa cada faixa 2× (por id e
  // por "albumId:trackNumber"); o fallback antigo devolvia cada faixa
  // DUPLICADA. Dedupe por id protege o caso de album.tracks vazio.
  const seen = new Set();
  return Object.values(SITE.tracks || {})
    .filter((t) => {
      if (!t || t.albumId !== album.id || t.id == null) return false;
      const key = String(t.id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (a.trackNumber || 0) - (b.trackNumber || 0));
}

let audio = null;
let currentTrackIdentity = null;
let previewState = { active: false, start: 0, end: Infinity };
let previewNoticeTrackKey = '';
let isSeeking = false;
let lastVolume = 0.8;
let muted = false;

let playerQueue = [];
let playerQueueIndex = -1;
let shuffleEnabled = false;

let currentStream = null;
let renewTimer = null;
let currentAbortController = null;
let isRenewing = false;

let _rentContext = { albumId: null, trackIndex: null, trackId: null, planId: null, kind: 'track' };

// ─────────────────────────────────────────────────────────────
// P-03 (auditoria 03/12/2026): devolve APENAS os planos de aluguel do
// item aberto no modal. Antes, o modal exibia o pool global (produtos de
// todas as faixas combinados) — o usuário via preço de outra faixa e, ao
// confirmar, o backend rejeitava (404 "Produto de aluguel não encontrado
// para este item"). Faixa → produtos cujo trackId bate com a faixa
// selecionada; Álbum → produtos cujo albumId bate com o álbum.
// ─────────────────────────────────────────────────────────────
function rentalPlansFor(kind) {
  if (kind === 'track') {
    const track = findTrackByIndex(_rentContext.albumId, _rentContext.trackIndex);
    const trackId = _rentContext.trackId || (track ? track.id : null);
    if (!trackId) return [];
    return (SITE.rentalPlans || []).filter(
      (p) => p && p.trackId && String(p.trackId) === String(trackId)
    );
  }
  const albumId = _rentContext.albumId;
  if (!albumId) return [];
  return (SITE.albumRentalPlans || []).filter(
    (p) => p && p.albumId && String(p.albumId) === String(albumId)
  );
}

// ─────────────────────────────────────────────────────────────
// BOOT
// ─────────────────────────────────────────────────────────────
// PERF (04/12/2026 — "delays na página principal e em outras áreas"):
// antes, o boot ESPERAVA /api/public (banco Neon remoto + 5 queries) antes de
// desenhar qualquer seção — em cold start o usuário ficava segundos vendo a
// página vazia. Agora:
//   1. O último catálogo conhecido é salvo em sessionStorage a cada carga
//      bem-sucedida (snapshot local);
//   2. No boot, o snapshot é aplicado ANTES da rede → pintura instantânea;
//   3. /api/public é buscado em segundo plano (agora com queries paralelas e
//      micro-cache no servidor) e as seções são re-renderizadas com dados
//      frescos logo em seguida.
// Todas as funções de render são idempotentes (innerHTML overwrite + guards
// dataset.bound/carouselInit), então a dupla passada é segura.
const CATALOG_SNAPSHOT_KEY = 'jm.public.snapshot.v1';
const CATALOG_SNAPSHOT_MAX_BYTES = 2 * 1024 * 1024; // 2MB — abaixo do limite do sessionStorage

function saveCatalogSnapshot(json) {
  try {
    if (!json || json.ok !== true) return;
    const payload = JSON.stringify({ savedAt: Date.now(), json });
    if (payload.length > CATALOG_SNAPSHOT_MAX_BYTES) return;
    sessionStorage.setItem(CATALOG_SNAPSHOT_KEY, payload);
  } catch { /* quota/Safari privado — segue sem snapshot */ }
}

function hydrateCatalogSnapshot() {
  try {
    const raw = sessionStorage.getItem(CATALOG_SNAPSHOT_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    const json = parsed && parsed.json;
    if (!json || json.ok !== true) return false;
    applyPublicJson(json);
    SITE._catalogHydrated = true;
    const ageSec = Math.max(0, Math.round((Date.now() - (parsed.savedAt || 0)) / 1000));
    console.log(`⚡ catálogo pintado do snapshot local (idade: ${ageSec}s)`);
    return true;
  } catch { return false; }
}

async function boot() {
  // P-02 (auditoria 03/12/2026 — "quebrou, não está aparecendo mais nada"):
  // cada passo roda isolado: o que falhar é registrado, e o restante continua.
  let failures = [];
  const safeRun = (label, fn, sink) => {
    try {
      fn();
    } catch (err) {
      (sink || failures).push(label);
      console.error(`❌ boot: passo "${label}" falhou:`, err);
    }
  };

  const runCatalogSteps = (sink) => {
    safeRun('applyContentToSite', applyContentToSite, sink);
    safeRun('renderDiscography', renderDiscography, sink);
    safeRun('renderPlaylists', renderPlaylists, sink);
    safeRun('renderArtistHero', renderArtistHero, sink);
    safeRun('renderArtistStats', renderArtistStats, sink);
    safeRun('renderSpotifySections', renderSpotifySections, sink);
    safeRun('initCarousels', initCarousels, sink);
    safeRun('initDiscoNav', initDiscoNav, sink);
    safeRun('bindArtistTabs', bindArtistTabs, sink);
    safeRun('applyArtistTabFilter', () => applyArtistTabFilter(SITE.artistTab || 'todos'), sink);
  };

  // 1) Pintura imediata com o último catálogo conhecido (sem esperar rede).
  const hydrated = hydrateCatalogSnapshot();
  if (hydrated) runCatalogSteps([]); // falhas aqui são descartáveis — a passada fresca abaixo decide o aviso

  // 2) Dados frescos (usuário + catálogo) em paralelo, em segundo plano.
  try {
    await Promise.allSettled([loadPublicData(), loadUser()]);
    if (!SITE.content) SITE.content = clone(DEFAULT_CONTENT);
  } catch (err) {
    console.error('❌ boot: carga de dados falhou:', err);
  }

  // 3) Render definitivo com os dados que chegaram (ou com o snapshot,
  //    se a rede falhou — nunca deixa a página vazia por causa da API).
  failures = [];
  safeRun('initPlayer', initPlayer);
  runCatalogSteps(failures);
  safeRun('updateAuthUI', updateAuthUI);
  // AUD-01 (05/12/2026 — "botão de alugar e de assinar não funcionam /
  // direcionam para o index"): o binding era PULADO quando o catálogo era
  // hidratado do snapshot (sessionStorage). Mas handlers de evento não
  // sobrevivem a um reload — na 2ª visita, no F5 e na volta do Mercado
  // Pago nenhum botão era ligado: "Alugar", "Assinar", login, modais,
  // tudo morto. bindGlobalEvents roda UMA vez por carga: sempre chamar,
  // hidratou ou não (guards dataset.bound evitam duplo-bind interno).
  safeRun('bindGlobalEvents', bindGlobalEvents);

  try {
      initRadio({
        isPremium,
        toast,
        findAlbum,
        findTrackByIndex,
        playFromDiscography,
        shuffleArray,
        collectAllTracks,
        openModal,
        closeModal,
        esc,
        safeMediaUrl,
        setQueue: (queue) => {
          if (!Array.isArray(queue)) {
            playerQueue = [];
            playerQueueIndex = -1;
            return;
          }
          playerQueue = queue
            .filter(t => t && t.albumId != null && t.trackId != null)
            .map(t => ({
              albumId: String(t.albumId),
              trackId: String(t.trackId),
              trackIndex: t.trackIndex ?? null
            }));
          playerQueueIndex = playerQueue.length ? 0 : -1;
        },
        getQueue: () => playerQueue.map(t => ({ ...t })),
        getQueueIndex: () => playerQueueIndex,
        setQueueIndex: (idx) => {
          if (Number.isInteger(idx) && idx >= 0 && idx < playerQueue.length) playerQueueIndex = idx;
        }
      });
  } catch (err) {
    console.error('[radio] initRadio falhou:', err);
  }

  try { checkAlbumHash(); } catch (err) { console.error('❌ boot: checkAlbumHash falhou:', err); }
  try { checkRentParam(); } catch (err) { console.error('❌ boot: checkRentParam falhou:', err); }

  // P-02: se algum passo do boot falhou, avisa o usuário VISIVELMENTE em
  // vez de deixar a página parecer vazia/quebrada sem explicação.
  if (failures.length) showBootFailureNotice(failures);
  console.log('✅ site.js pronto');
}

function showBootFailureNotice(labels) {
  try {
    if (document.getElementById('bootFailNotice')) return;
    const banner = document.createElement('div');
    banner.id = 'bootFailNotice';
    banner.setAttribute('role', 'alert');
    banner.style.cssText = 'position:fixed;bottom:1rem;left:50%;transform:translateX(-50%);z-index:9999;background:#2b1414;color:#eee9e0;border:1px solid #a33;border-radius:10px;padding:0.75rem 1.25rem;font-size:0.85rem;max-width:90vw;text-align:center;box-shadow:0 4px 16px rgba(0,0,0,.4);';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Recarregar';
    btn.style.cssText = 'margin-left:0.5rem;cursor:pointer;background:var(--accent,#d4af37);color:#0b0a0c;border:0;border-radius:6px;padding:0.25rem 0.6rem;font-weight:600;';
    btn.addEventListener('click', () => location.reload());
    banner.appendChild(document.createTextNode(`Parte da página não carregou (${labels.join(', ')}). `));
    banner.appendChild(btn);
    document.body.appendChild(banner);
  } catch (err) {
    console.error('❌ boot: banner de falha não pôde ser exibido:', err);
  }
}

// ─────────────────────────────────────────────────────────────
// Deep merge helper
// ─────────────────────────────────────────────────────────────
function deepMerge(target, source) {
  if (Array.isArray(source)) return JSON.parse(JSON.stringify(source));
  if (!source || typeof source !== 'object') return source === undefined ? target : source;

  const out = { ...target };
  for (const key of Object.keys(source)) {
    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      out[key] = deepMerge(target[key] || {}, source[key]);
    } else {
      out[key] = source[key];
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// FETCH
// ─────────────────────────────────────────────────────────────
// PERF: aplica o payload de /api/public no estado SITE (usado pelo boot para
// pintura instantânea via snapshot e pela carga em segundo plano).
// CAT-04: re-renderiza as seções do catálogo após uma recuperação via retry
// (mesmos passos do boot, cada um isolado — render é idempotente).
// site.js é um ES module: as funções vivem no escopo do módulo (não em
// window), então a lista referencia as próprias funções diretamente.
function rerenderCatalogSections() {
  const steps = [
    applyContentToSite, renderDiscography, renderPlaylists,
    renderArtistHero, renderArtistStats, renderSpotifySections,
    () => applyArtistTabFilter(SITE.artistTab || 'todos'),
    initCarousels,
    initDiscoNav // NAV-01: reaplica busca/ordenação/modo após re-render do catálogo
  ];
  for (const fn of steps) {
    try { if (typeof fn === 'function') fn(); }
    catch (err) { console.warn(`[public] re-render falhou em ${fn.name || 'passo'}:`, err); }
  }
}

function applyPublicJson(json) {
  // CAT-01 (04/12/2026 — "nenhum álbum encontrado no banco"): uma carga
  // bem-sucedida limpa a flag de erro, para que "0 álbuns" significue de
  // fato "nenhum álbum publicado no banco" e não uma falha de rede antiga.
  // CAT-03: a API pode também informar albumsError=true (falha transitória
  // de banco no servidor) — nesse caso a UI mostra indisponibilidade,
  // mesmo com ok:true.
  SITE._catalogError = json.albumsError === true;
  // CAT-07 (05/12/2026 — "R$ 0 nos planos"): plansError=true significa que a
  // consulta de planos falhou no servidor — a UI NÃO deve inventar preço.
  SITE._plansUnavailable = json.plansError === true;
  SITE.content = json.content && typeof json.content === 'object'
    ? deepMerge(clone(DEFAULT_CONTENT), json.content)
    : clone(DEFAULT_CONTENT);

  SITE.albums = Array.isArray(json.albums) ? json.albums : [];
  console.log('🔥 Álbuns carregados:', SITE.albums.length);

  SITE.tracks = {};
  if (Array.isArray(json.tracks)) {
    for (const t of json.tracks) {
      if (!t) continue;
      if (t.id) SITE.tracks[t.id] = t;
      if (t.albumId && t.trackNumber != null) {
        SITE.tracks[`${t.albumId}:${t.trackNumber}`] = t;
      }
    }
  }

  SITE.plans = {};
  if (Array.isArray(json.plans)) {
    for (const p of json.plans) {
      if (!p || !p.id) continue;
      const nameLower = String(p.name || '').toLowerCase();
      let kind = null;
      if (nameLower.includes('anual') || nameLower.includes('annual') || nameLower.includes('ano')) {
        kind = 'anual';
      } else if (nameLower.includes('mensal') || nameLower.includes('monthly') || nameLower.includes('mês') || nameLower.includes('mes') || nameLower.includes('premium') || nameLower.includes('pro')) {
        kind = 'premium';
      }

      SITE.plans[p.id] = {
        ...p,
        kind,
        priceCents: Number(p.priceCents) || 0,
        available: p.available !== false && (kind === null || Number(p.priceCents) > 0)
      };
    }
  }

  SITE.rentalPlans = [];
  SITE.albumRentalPlans = [];

  // P-03 (auditoria 03/12/2026 — "preço por faixa incoerente"):
  // cada produto de aluguel pertence a UMA faixa OU a um álbum
  // (rental_products: trackId XOR albumId). Os pools guardam todos os
  // produtos SEM dedupe por label/duração — faixas diferentes podem ter
  // preços diferentes para a mesma duração, e o dedupe antigo fazia a
  // faixa B exibir o preço da faixa A. A filtragem correta por
  // faixa/álbum acontece em rentalPlansFor(), na abertura do modal.
  if (Array.isArray(json.rentalPlans) && json.rentalPlans.length) {
    const allPlans = json.rentalPlans
      .filter((p) => p && p.id && p.available !== false && Number(p.price) > 0)
      .map((p) => ({
        id: String(p.id),
        label: String(p.label || p.id),
        days: Number(p.days) || 1,
        hours: Number(p.hours) || 0,
        price: Number(p.price) || 0,
        priceCents: Number(p.priceCents) || Math.round((Number(p.price) || 0) * 100),
        popular: !!p.popular,
        available: true,
        trackId: p.trackId || null,
        albumId: p.albumId || null
      }))
      .filter((p, i, arr) => arr.findIndex((x) => x.id === p.id) === i);

    SITE.rentalPlans = allPlans.filter((p) => p.trackId);
    SITE.albumRentalPlans = allPlans.filter((p) => p.albumId);
  }

  if (!SITE.rentalPlans.length) {
    // Sem produtos de faixa no banco: mantém apenas os metadados de
    // exibição (price 0 / available false). rentalPlansFor() devolve
    // lista vazia para qualquer faixa, e o modal mostra
    // "indisponível" — nunca o preço de outra faixa.
    SITE.rentalPlans = RENTAL_PLANS_FALLBACK.map((p) => ({
      ...p,
      price: 0,
      available: false,
      trackId: null,
      albumId: null
    }));
  }
  // P-03: sem fallback fabricado para álbuns. Antes, os planos de faixa
  // viravam planos de álbum com albumId 'fallback' — que jamais passaria
  // na validação do backend (payments exige product.albumId === albumId)
  // e só gerava 404 no checkout. Sem produtos de álbum reais, a aba
  // "Álbum inteiro" fica desabilitada.
}

async function fetchPublicCatalog() {
  // PERF (04/12/2026): sem "?t=Date.now()" e sem cache:'no-store' — o
  // cache-buster forçava uma ida completa ao banco a CADA visita. A API
  // agora define Cache-Control público curto + micro-cache no servidor,
  // e o snapshot em sessionStorage cobre a pintura instantânea.
  const response = await fetch('/api/public', {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    // DB-01: inclui o código de erro da API (ex.: [DATABASE_NOT_CONFIGURED])
    // para o console ficar diagnosticável sem acesso aos logs da Vercel.
    let apiErrorCode = null;
    try { apiErrorCode = (await response.json())?.error || null; } catch { /* corpo não-JSON */ }
    throw new Error(`Erro HTTP ${response.status} ao carregar catálogo.${apiErrorCode ? ` [${apiErrorCode}]` : ''}`);
  }

  const json = await response.json();

  if (!json || json.ok !== true) {
    throw new Error(json?.error || 'Resposta inválida da API pública.');
  }

  // CAT-03: albumsError=true significa que a consulta de álbuns falhou
  // no servidor (Neon transitório). Tratamos como falha para o usuário
  // (aviso de indisponibilidade) e tentamos novamente em segundo plano.
  if (json.albumsError === true) {
    throw new Error('CATALOG_ALBUMS_ERROR');
  }

  return json;
}

// CAT-04 (04/12/2026): auto-retry EM SEGUNDO PLANO com backoff — quedas
// transitórias do Neon (cold start, instabilidade de rede) se resolvem
// sozinhas em até ~21s sem o usuário recarregar a página. Importante:
// os retries NUNCA bloqueiam o boot — a primeira pintura acontece com o
// snapshot/default imediatamente, e a recuperação re-renderiza as seções.
let catalogRetryTimer = null;
function scheduleCatalogRetries() {
  if (catalogRetryTimer) return; // já existe uma fila de tentativas em curso
  const RETRY_DELAYS_MS = [3000, 6000, 12000];
  let i = 0;
  const tick = async () => {
    catalogRetryTimer = null;
    try {
      const json = await fetchPublicCatalog();
      applyPublicJson(json);
      SITE._catalogHydrated = false;
      saveCatalogSnapshot(json);
      rerenderCatalogSections();
      console.log(`[public] catálogo recuperado automaticamente (retry ${i + 1})`);
    } catch (err) {
      console.error(`[public] retry ${i + 1} falhou:`, err.message);
      i++;
      if (i < RETRY_DELAYS_MS.length) catalogRetryTimer = setTimeout(tick, RETRY_DELAYS_MS[i]);
      else console.warn('[public] catálogo indisponível após todas as tentativas.');
    }
  };
  catalogRetryTimer = setTimeout(tick, RETRY_DELAYS_MS[0]);
}

// CAT-06 (04/12/2026): botão "Tentar novamente" na caixa de erro do catálogo —
// o usuário não precisa mais recarregar a página manualmente; o clique zera a
// fila de retries em curso e força uma nova carga imediata. Exposto em
// window porque site.js é ES module e o botão é criado via innerHTML.
async function retryCatalogNow() {
  try {
    if (catalogRetryTimer) {
      clearTimeout(catalogRetryTimer);
      catalogRetryTimer = null;
    }
    await loadPublicData();
    rerenderCatalogSections();
  } catch (err) {
    console.warn('[public] retry manual falhou:', err);
  }
}
if (typeof window !== 'undefined') {
  window.__retryCatalog = retryCatalogNow;
}

async function loadPublicData() {
  try {
    const json = await fetchPublicCatalog();
    applyPublicJson(json);
    SITE._catalogHydrated = false;
    saveCatalogSnapshot(json);
  } catch (err) {
    console.error('[public] falha:', err);
    // CAT-01: marca que a última tentativa de catálogo FALHOU — a UI usa esta
    // flag para mostrar "catálogo indisponível" em vez de "nenhum álbum no
    // banco", que enganava o diagnóstico (API fora ≠ banco vazio).
    SITE._catalogError = true;
    // CAT-07: sem carga bem-sucedida, os preços reais dos planos estão
    // indisponíveis — o modal mostra "—" em vez de "R$ 0" (que parecia
    // promoção/grátis e confundia o usuário).
    SITE._plansUnavailable = true;

    // CAT-04: agenda a recuperação automática em segundo plano.
    scheduleCatalogRetries();

    // PERF: se já pintamos com o snapshot local, NÃO apagamos o que está na
    // tela por causa de uma falha transitória de rede — o visitante continua
    // vendo o catálogo (dados públicos) em vez de uma página vazia.
    if (SITE._catalogHydrated) {
      console.warn('[public] mantendo catálogo do snapshot local (API indisponível).');
      return;
    }
    SITE.content = clone(DEFAULT_CONTENT);
    SITE.albums = [];
    SITE.tracks = {};
    SITE.plans = {};
    SITE.rentalPlans = RENTAL_PLANS_FALLBACK.map((p) => ({ ...p, price: 0, available: false }));
    SITE.albumRentalPlans = [];
  }
}

// P1 (auditoria 28/11/2026): o access token dura 15 min e NADA no cliente
// chamava POST /api/auth?action=refresh — a sessão morria a cada carregamento
// após 15 min, apesar do cookie de refresh de 30 dias. Tenta renovar uma
// única vez quando o /me devolve 401 (guard evita loop de retry).
let _refreshAttempted = false;
async function tryRefreshSession() {
  if (_refreshAttempted) return false;
  _refreshAttempted = true;
  try {
    const r = await fetch('/api/auth?action=refresh', { method: 'POST', credentials: 'include' });
    if (!r.ok) return false;
    const j = await r.json().catch(() => null);
    return j?.ok === true;
  } catch {
    return false;
  }
}

async function loadUser() {
  // D-01 (auditoria 04/12/2026): o guard de "modo não produção" anulava a
  // sessão em localhost — logo após o cadastro, loadUser() sobrescrevia
  // SITE.user com null e a interface nunca mostrava o usuário logado
  // (chip, plano, aluguéis). A API de sessão funciona em qualquer host
  // (cookies httpOnly), então o carregamento passa a ser uniforme.
  try {
    let r = await fetch('/api/auth?action=me', { credentials: 'include' });
    if (r.status === 401) {
      const refreshed = await tryRefreshSession();
      if (refreshed) {
        r = await fetch('/api/auth?action=me', { credentials: 'include' });
      }
    }
    if (r.status === 401) {
      SITE.user = null;
      SITE.rentals = [];
      return;
    }
    if (!r.ok) {
      console.warn('[auth] Falha temporária ao verificar sessão:', r.status);
      return;
    }
    const json = await r.json();
    if (json.ok && json.user) {
      // F-01: o plano vem no topo da resposta do backend
      SITE.user = { ...json.user, plan: json.plan, planDegraded: json.planDegraded };
      SITE.rentals = Array.isArray(json.rentals) ? json.rentals : []; // F-02: backend passa a devolver
    } else {
      SITE.user = null;
      SITE.rentals = [];
    }
  } catch {
    console.warn('[auth] Erro de rede — mantendo estado anterior.');
  }
}

// ─────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────
function isPremium() {
  const plan = String(SITE.user?.plan || '').trim().toLowerCase();
  return plan === 'premium' || plan === 'anual';
}

function trackInfo(albumId, trackIndexOrId) {
  if (SITE.tracks[trackIndexOrId]) return SITE.tracks[trackIndexOrId];
  return SITE.tracks[`${albumId}:${trackIndexOrId}`] || null;
}

function isRented(albumId, trackIndex) {
  const key = `${albumId}:${trackIndex}`;
  const now = Date.now();
  return SITE.rentals.some(
    (r) => r.trackKey === key && new Date(r.expiresAt).getTime() > now
  );
}

function ownsTrack(albumId, trackIndex) {
  return isRented(albumId, trackIndex);
}

function isLocked(albumId, trackIndex) {
  return !isPremium() && !ownsTrack(albumId, trackIndex);
}

function findAlbum(albumId) {
  return SITE.albums.find((a) => String(a.id) === String(albumId)) || null;
}

function findTrackByIndex(albumId, realTrackIndexOrId) {
  const album = findAlbum(albumId);
  if (!album || realTrackIndexOrId == null) return null;

  const searchValue = String(realTrackIndexOrId).trim();
  if (!searchValue) return null;

  const tracks = resolveAlbumTracks(album);

  const byId = tracks.find(track =>
    track?.id != null && String(track.id) === searchValue
  );
  if (byId) return byId;

  const numericIndex = Number(searchValue);
  if (!Number.isInteger(numericIndex) || numericIndex < 0) return null;

  return tracks.find(track => {
    if (!track) return false;
    const index = track.trackNumber ?? track.trackIndex;
    return index != null &&
      Number.isInteger(Number(index)) &&
      Number(index) === numericIndex;
  }) || null;
}

function collectAllTracks() {
  // RADIO-01 (06/12/2026): regra movida para js/radio-queue.js (coletor
  // canônico, puro e testado). Antes, qualquer faixa com track_number
  // NULL/negativo era descartada AQUI — faixas importadas em massa nasceram
  // sem número (schema não obriga) e a rádio do index ficava menor que o
  // catálogo (336 × 388). A resolução ao tocar continua por trackId
  // (findTrackByIndex prioriza id), então o fallback de índice é inócuo
  // para a reprodução — apenas garante que nenhuma faixa suma da fila.
  return collectRadioTracks(SITE.albums, resolveAlbumTracks);
}

// ─────────────────────────────────────────────────────────────
// APPLY CONTENT
// ─────────────────────────────────────────────────────────────
function applyContentToSite() {
  const c = SITE.content;
  if (!c) return;

  document.title = c.branding?.meta?.title || 'Joseph Matthos';
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc && c.branding?.meta?.description) {
    metaDesc.setAttribute('content', c.branding.meta.description);
  }

  const logo = document.getElementById('siteLogo');
  if (logo) {
    logo.innerHTML =
      esc(c.branding?.nameParts?.first || 'Joseph') +
      ' <span>' +
      esc(c.branding?.nameParts?.accent || 'Matthos') +
      '</span>';
  }

  const footer = document.getElementById('footerText');
  if (footer) footer.textContent = c.branding?.footer || '';

  const a = c.aparencia || {};
  const root = document.documentElement.style;
  if (a.bg) root.setProperty('--bg', a.bg);
  if (a.accent) root.setProperty('--accent', a.accent);
  if (a.text) root.setProperty('--text', a.text);
  if (a.accentDark) root.setProperty('--accent-dark', a.accentDark);
  if (a.border) root.setProperty('--border', a.border);

  applyBackgroundImage(c.branding?.bgImage);

  const heroTitle = document.getElementById('heroTitle');
  if (heroTitle) heroTitle.innerHTML = sanitizeRichText(c.hero?.title);
  const heroSub = document.getElementById('heroSub');
  if (heroSub) heroSub.textContent = c.hero?.subtitle || '';

  const sobreTitle = document.getElementById('sobreTitle');
  if (sobreTitle) sobreTitle.innerHTML = sanitizeRichText(c.sobre?.title);
  const sobreSub = document.getElementById('sobreSub');
  if (sobreSub) sobreSub.textContent = c.sobre?.subtitle || '';
  applyImageSafe(document.getElementById('sobreImg'), c.sobre?.image, 'has-img');

  const sobreText = document.getElementById('sobreText');
  if (sobreText) {
    const paragraphs = String(c.sobre?.paragraphs || '')
      .split('\n')
      .filter((p) => p.trim());
    sobreText.innerHTML =
      paragraphs.map((p) => `<p>${sanitizeHtml(p)}</p>`).join('') +
      (c.sobre?.quote ? `<div class="quote">${esc(c.sobre.quote)}</div>` : '');
  }

  const filTitle = document.getElementById('filosofiaTitle');
  if (filTitle) filTitle.innerHTML = sanitizeRichText(c.filosofia?.title);
  const filSub = document.getElementById('filosofiaSub');
  if (filSub) filSub.textContent = c.filosofia?.subtitle || '';

  const frasesGrid = document.getElementById('frasesGrid');
  if (frasesGrid) {
    frasesGrid.innerHTML = (c.filosofia?.frases || [])
      .map((f) => `
        <div class="frase-card">
          <p>"${esc(f.text)}"</p>
          <span class="author">— ${esc(f.author)}</span>
        </div>`)
      .join('');
  }

  const discoTitle = document.getElementById('discoTitle');
  if (discoTitle) discoTitle.innerHTML = sanitizeRichText(c.discografia?.title);
  const discoSub = document.getElementById('discoSub');
  if (discoSub) discoSub.textContent = c.discografia?.subtitle || '';

  const plansTitle = document.getElementById('plansModalTitle');
  if (plansTitle) plansTitle.innerHTML = sanitizeRichText(c.planos?.title);
  const plansSub = document.getElementById('plansModalSub');
  if (plansSub) plansSub.textContent = c.planos?.subtitle || '';
  renderPlans();

  const cTitle = document.getElementById('contatoTitle');
  if (cTitle) cTitle.innerHTML = sanitizeRichText(c.contato?.title);
  const cSub = document.getElementById('contatoSub');
  if (cSub) cSub.textContent = c.contato?.subtitle || '';
  const cHeading = document.getElementById('contatoHeading');
  if (cHeading) cHeading.textContent = c.contato?.heading || '';
  const cDesc = document.getElementById('contatoDesc');
  if (cDesc) cDesc.textContent = c.contato?.description || '';

  const socialLinks = document.getElementById('socialLinks');
  if (socialLinks) {
    const socials = Array.isArray(c.contato?.socials) ? c.contato.socials : [];
    if (!socials.length) {
      socialLinks.innerHTML = '';
    } else {
      socialLinks.innerHTML = socials
        .map((s) => {
          if (!s || typeof s !== 'object') return '';
          const network = normalizeNetwork(s.network || s.icon || s.type || s.name || 'link');
          const label = s.label || s.name || SOCIAL_LABELS[network] || network;
          const url = safeExternalUrl(s.url || s.link || s.href || '#');
          if (!url || url === '#') return '';
          return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer"
                     class="ad-social-icon ${esc(network)}"
                     data-label="${esc(label)}"
                     aria-label="${esc(label)}">${getSocialIconHTML(network)}</a>`;
        })
        .filter(Boolean)
        .join('');
    }
  }
}

// ─────────────────────────────────────────────────────────────
// ARTIST HERO
// ─────────────────────────────────────────────────────────────
function renderArtistHero() {
  const avatar = document.getElementById('artistAvatar');
  const banner = document.getElementById('artistBanner');
  const c = SITE.content;

  if (avatar) {
    // AUDIT 06/12/2026: era fixado em pub-…r2.dev (CDN legado) — o avatar é
    // asset local do site; URL relativa funciona em qualquer domínio/CDN
    // (josephmatthos.com.br, Render, localhost) sem dependência de bucket.
    const imageUrl = 'assets/img/avatarjm.webp';
    const safe = safeMediaUrl(imageUrl);

    if (safe) {
      avatar.style.display = 'block';
      avatar.style.backgroundImage = `url('${safe}')`;
      avatar.style.backgroundSize = 'cover';
      avatar.style.backgroundPosition = 'center';
      avatar.classList.add('visible');
    } else {
      avatar.style.display = 'none';
    }
  }

  if (banner) {
    banner.style.backgroundImage = 'transparent';
  }

  const followBtn = document.getElementById('followBtn');
  if (followBtn) {
    const isFollowing = localStorage.getItem('jm_following') === '1';
    followBtn.textContent = isFollowing ? 'SEGUINDO' : 'SIGA';
    followBtn.classList.toggle('following', isFollowing);

    if (followBtn.dataset.bound !== '1') {
      followBtn.dataset.bound = '1';
      followBtn.addEventListener('click', () => {
        const now = localStorage.getItem('jm_following') === '1';
        const newState = !now;
        localStorage.setItem('jm_following', newState ? '1' : '0');

        followBtn.textContent = newState ? 'SEGUINDO' : 'SIGA';
        followBtn.classList.toggle('following', newState);

        renderArtistStats();
        toast(newState ? 'Seguindo Joseph Matthos' : 'Deixou de seguir', '✦');
      });
    }
  }

  const settingsBtn = document.getElementById('settingsBtn');
  if (settingsBtn && settingsBtn.dataset.bound !== '1') {
    settingsBtn.dataset.bound = '1';
    settingsBtn.addEventListener('click', () => {
      const isLiked = localStorage.getItem('jm_liked_artist') === '1';
      const newState = !isLiked;
      localStorage.setItem('jm_liked_artist', newState ? '1' : '0');
      
      settingsBtn.classList.toggle('liked', newState);
      settingsBtn.style.color = newState ? '#e63946' : '';
      
      renderArtistStats();
      toast(newState ? 'Você curtiu Joseph Matthos!' : 'Curtida removida.', '❤️');
    });
    
    if (localStorage.getItem('jm_liked_artist') === '1') {
      settingsBtn.classList.add('liked');
      settingsBtn.style.color = '#e63946';
    }
  }
}

// ─────────────────────────────────────────────────────────────
// ESTATÍSTICAS (SEGUIDORES E CURTIDAS)
// ─────────────────────────────────────────────────────────────
function renderArtistStats() {
  const BASE_FOLLOWERS = 1250;
  const BASE_LIKES = 3400;

  const isFollowing = localStorage.getItem('jm_following') === '1';
  const isLiked = localStorage.getItem('jm_liked_artist') === '1';

  const totalFollowers = BASE_FOLLOWERS + (isFollowing ? 1 : 0);
  const totalLikes = BASE_LIKES + (isLiked ? 1 : 0);

  const elFollowers = document.getElementById('statFollowers');
  const elLikes = document.getElementById('statPlays');

  if (elFollowers) elFollowers.textContent = totalFollowers.toLocaleString('pt-BR');
  if (elLikes) elLikes.textContent = totalLikes.toLocaleString('pt-BR');
}

// ─────────────────────────────────────────────────────────────
// ABAS DO ARTISTA
// ─────────────────────────────────────────────────────────────
function bindArtistTabs() {
  document.querySelectorAll('.artist-tab').forEach((tab) => {
    if (tab.dataset.bound === '1') return;
    tab.dataset.bound = '1';
    tab.addEventListener('click', () => {
      document.querySelectorAll('.artist-tab').forEach((t) => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
      });
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');

      const target = tab.dataset.artistTab || 'todos';
      SITE.artistTab = target;

      applyArtistTabFilter(target);
    });
  });
}

function applyArtistTabFilter(tab) {
  const secLancamentos = document.getElementById('secao-lancamentos');
  const secMaisOuvidos = document.getElementById('secao-mais-ouvidos');
  const secDiscografia = document.getElementById('discografia');

  const allSections = [secLancamentos, secMaisOuvidos, secDiscografia].filter(Boolean);
  allSections.forEach((el) => { el.style.display = 'none'; });

  switch (tab) {
    case 'todos':
      allSections.forEach((el) => { el.style.display = ''; });
      break;
    case 'lancamentos':
      if (secLancamentos) secLancamentos.style.display = '';
      break;
    case 'discografia':
      if (secDiscografia) secDiscografia.style.display = '';
      break;
    case 'mais-ouvidos':
      if (secMaisOuvidos) secMaisOuvidos.style.display = '';
      break;
    default:
      allSections.forEach((el) => { el.style.display = ''; });
  }

  if (typeof initCarousels === 'function') {
    requestAnimationFrame(() => initCarousels());
  }
}

// ============================================================
// CARROSSEL
// ============================================================
function initCarousels() {
  document.querySelectorAll('.section-amz .section-amz-nav').forEach((nav) => {
    const section = nav.closest('.section-amz');
    if (!section) return;
    if (section.id === 'discografia') return;
    if (section.classList.contains('section-amz-discografia')) return;

    const grid = section.querySelector('.amz-grid');
    if (!grid) return;

    // CAT-05 (04/12/2026): modo não-destrutivo — a grade original PERMANECE
    // no DOM (escondida) como fonte de dados. Antes, grid.remove() apagava
    // #gridLancamentos depois do boot, e a recuperação automática do catálogo
    // (CAT-04) não tinha mais onde pintar. Agora: re-render escreve na grade
    // escondida e a chamada seguinte ao initCarousels sincroniza o carrossel.
    if (grid.dataset.carouselInit === '1') {
      // MODO REFRESH: sincroniza o track visível com o novo conteúdo da grade.
      // Só age quando a grade tem conteúdo NOVO (re-render da recuperação);
      // um refresh com grade vazia é no-op — não pode limpar o track, porque
      // após o 1º init a grade fica vazia (os cards moram no track).
      const track = section.querySelector('.amz-carousel-track');
      if (!track) return;
      const fresh = Array.from(grid.children);
      if (fresh.length === 0) return;
      Array.from(track.children).forEach((c) => c.remove());
      fresh.forEach((child) => track.appendChild(child));
      grid.style.display = 'none';
      track.dispatchEvent(new Event('scroll')); // atualiza setas
      return;
    }
    grid.dataset.carouselInit = '1';

    const wrapper = document.createElement('div');
    wrapper.className = 'amz-carousel';
    grid.parentNode.insertBefore(wrapper, grid);

    const track = document.createElement('div');
    track.className = 'amz-carousel-track';
    wrapper.appendChild(track);

    Array.from(grid.children).forEach((child) => track.appendChild(child));
    // CAT-05: esconde a grade sem removê-la (era grid.remove()).
    grid.style.display = 'none';
    wrapper.appendChild(grid);

    const prevBtn = nav.querySelector('[data-carousel-prev]') || nav.querySelectorAll('.amz-arrow')[0];
    const nextBtn = nav.querySelector('[data-carousel-next]') || nav.querySelectorAll('.amz-arrow')[1];
    if (!prevBtn || !nextBtn) return;

    const SCROLL_AMOUNT = 480;

    const updateArrows = () => {
      const atStart = track.scrollLeft <= 2;
      const atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
      prevBtn.classList.toggle('is-disabled', atStart);
      nextBtn.classList.toggle('is-disabled', atEnd);
    };

    prevBtn.addEventListener('click', () => track.scrollBy({ left: -SCROLL_AMOUNT, behavior: 'smooth' }));
    nextBtn.addEventListener('click', () => track.scrollBy({ left: SCROLL_AMOUNT, behavior: 'smooth' }));
    track.addEventListener('scroll', updateArrows, { passive: true });
    updateArrows();
  });

  document.querySelectorAll('.section-spotify-link').forEach((link) => {
    if (link.dataset.bound === '1') return;
    const text = (link.textContent || '').trim().toUpperCase();
    if (text !== 'VER TUDO') return;
    link.dataset.bound = '1';
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const tabDiscografia = document.querySelector('[data-artist-tab="discografia"]');
      const tabTodos = document.querySelector('[data-artist-tab="todos"]');
      if (SITE.artistTab === 'lancamentos' || SITE.artistTab === 'mais-ouvidos') {
        if (tabDiscografia) tabDiscografia.click();
      } else if (tabTodos) {
        // mantém Todos
      }
      const target = document.getElementById('discografia');
      if (target) {
        setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
      }
    });
  });
}

// ─────────────────────────────────────────────────────────────
// SPOTIFY SECTIONS
// ─────────────────────────────────────────────────────────────
function renderSpotifySections() {
  const albums = SITE.albums || [];
  console.log('🔥 Renderizando', albums.length, 'álbuns');

  const lancamentosEl = document.getElementById('gridLancamentos');
  if (lancamentosEl) {
    if (albums.length === 0) {
      // CAT-01: mensagem depende da causa — erro de rede ≠ banco sem álbuns.
      // CAT-06: caixa de erro com botão "Tentar novamente" (sem depender de
      // recarga manual da página).
      lancamentosEl.innerHTML = SITE._catalogError
        ? '<div class="catalog-error-box">'
          + '<p>Catálogo temporariamente indisponível (falha ao consultar o servidor).</p>'
          + '<p class="catalog-error-hint">Tentando reconectar automaticamente… ou clique abaixo.</p>'
          + '<button type="button" class="catalog-retry-btn" data-action="retry-catalog">Tentar novamente</button>'
          + '</div>'
        : '<p style="color:white; text-align:center;">Nenhum álbum publicado no catálogo ainda.<br><small style="color:#a7a7a7;">Em breve novos lançamentos por aqui.</small></p>';

      const retryBtnL = lancamentosEl.querySelector('[data-action="retry-catalog"]');
      if (retryBtnL) retryBtnL.addEventListener('click', retryCatalogNow);
    } else {
      lancamentosEl.innerHTML = albums.map((a) => `
        <div class="spotify-card" data-spotify-card data-album-id="${esc(a.id)}" style="cursor:pointer;">
          <div class="spotify-card-cover">
            <img src="${esc(safeMediaUrl(a.coverUrl) || 'assets/img/tema.webp')}" alt="${esc(a.title)}" loading="lazy">
          </div>
          <div class="spotify-card-title">${esc(a.title)}</div>
          <div class="spotify-card-sub">Joseph Matthos</div>
        </div>
      `).join('');

      lancamentosEl.querySelectorAll('[data-spotify-card]').forEach(card => {
        card.addEventListener('click', () => {
          const albumId = card.dataset.albumId;
          const album = findAlbum(albumId);
          if (album) {
            const tracks = resolveAlbumTracks(album);
            if (tracks.length > 0 && tracks[0].id) {
              window.location.href = `/player.html?id=${encodeURIComponent(tracks[0].id)}`;
            }
          }
        });
      });
    }
  }

  const albunsRecentesEl = document.getElementById('gridAlbunsRecentes');
  if (albunsRecentesEl) {
    const sortedAlbums = [...albums].slice(0, 8);
    if (sortedAlbums.length === 0) {
      albunsRecentesEl.innerHTML = SITE._catalogError
        ? '<div class="catalog-error-box"><p>Catálogo temporariamente indisponível.</p>'
          + '<button type="button" class="catalog-retry-btn" data-action="retry-catalog">Tentar novamente</button></div>'
        : '<p style="color:white; text-align:center;">Nenhum álbum publicado ainda.</p>';

      const retryBtnR = albunsRecentesEl.querySelector('[data-action="retry-catalog"]');
      if (retryBtnR) retryBtnR.addEventListener('click', retryCatalogNow);
    } else {
      albunsRecentesEl.innerHTML = sortedAlbums.map((a) => `
        <div class="spotify-card" data-spotify-card data-album-id="${esc(a.id)}" style="cursor:pointer;">
          <div class="spotify-card-cover">
            <img src="${esc(safeMediaUrl(a.coverUrl) || 'assets/img/tema.webp')}" alt="${esc(a.title)}" loading="lazy">
          </div>
          <div class="spotify-card-title">${esc(a.title)}</div>
          <div class="spotify-card-sub">Joseph Matthos</div>
        </div>
      `).join('');

      albunsRecentesEl.querySelectorAll('[data-spotify-card]').forEach(card => {
        card.addEventListener('click', () => {
          const albumId = card.dataset.albumId;
          const album = findAlbum(albumId);
          if (album) {
            const tracks = resolveAlbumTracks(album);
            if (tracks.length > 0 && tracks[0].id) {
              window.location.href = `/player.html?id=${encodeURIComponent(tracks[0].id)}`;
            }
          }
        });
      });
    }
  }
}

// ─────────────────────────────────────────────────────────────
// NAV-01 — NAVEGAÇÃO DA DISCOGRAFIA (busca, ordenar, ver todos)
// Com 37+ álbuns, navegar só com as setas do carrossel é lento.
// Esta camada adiciona: busca por nome (ignora acentos), ordenação
// A–Z / Z–A / Recentes, contador e botão "Ver todos" que troca o
// carrossel por uma grade completa. Bônus: arrastar com o mouse no
// carrossel e navegação por teclado nos cards (Tab/Enter/←/→).
// ─────────────────────────────────────────────────────────────
let _discoCardIdsSig = '';
let _discoRecentesOrder = new Map();
let _discoLastApplied = { q: null, sort: null, view: null };

function discoNormalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function getDiscoTrack() {
  const section = document.getElementById('secao-lancamentos');
  if (!section) return null;
  // Antes do 1º initCarousels os cards moram na grade; depois, no track.
  return section.querySelector('.amz-carousel-track')
    || section.querySelector('#gridLancamentos')
    || null;
}

function enableDragScroll(track) {
  if (!track || track.dataset.dragBound === '1') return;
  track.dataset.dragBound = '1';

  let isDown = false;
  let startX = 0;
  let startScroll = 0;
  let moved = 0;
  let suppressClick = false;

  // Suprime o clique do card quando o mouse estava ARRASTANDO, não clicando.
  track.addEventListener('click', (e) => {
    if (!suppressClick) return;
    e.preventDefault();
    e.stopPropagation();
    suppressClick = false;
  }, true);

  // Imagens não podem iniciar drag nativo do navegador dentro do carrossel.
  track.addEventListener('dragstart', (e) => e.preventDefault());

  track.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return; // toque já rola nativamente
    if (track.closest('.disco-grid-mode')) return;           // na grade não há arrasto
    isDown = true;
    moved = 0;
    startX = e.clientX;
    startScroll = track.scrollLeft;
  });

  window.addEventListener('pointermove', (e) => {
    if (!isDown) return;
    const dx = e.clientX - startX;
    moved = Math.abs(dx);
    if (moved < 5) return;
    if (!track.classList.contains('is-dragging')) {
      track.classList.add('is-dragging');
      try { track.setPointerCapture(e.pointerId); } catch { /* sem captura, segue */ }
    }
    track.scrollLeft = startScroll - dx;
  }, { passive: true });

  const endDrag = () => {
    if (!isDown) return;
    isDown = false;
    track.classList.remove('is-dragging');
    if (moved > 6) {
      suppressClick = true;
      // Reativa o snap suave (o CSS de .is-dragging desligou) e atualiza setas.
      track.dispatchEvent(new Event('scroll'));
      setTimeout(() => { suppressClick = false; }, 80);
    }
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
}

function applyDiscoNav() {
  const section = document.getElementById('secao-lancamentos');
  if (!section) return;
  const track = getDiscoTrack();
  if (!track) return;
  const cards = Array.from(track.children)
    .filter((el) => el.classList && el.classList.contains('spotify-card'));
  const toolbar = document.getElementById('discoToolbar');
  const emptyEl = document.getElementById('discoEmpty');
  const countEl = document.getElementById('discoCount');
  const searchClear = document.getElementById('discoSearchClear');

  // Sem álbuns publicados (ou caixa de erro de catálogo): barra oculta.
  if (toolbar) toolbar.hidden = cards.length === 0;

  // Ordem "Recentes" canônica: capturada quando o CONJUNTO de cards muda
  // (1º render e re-renders do catálogo). A assinatura é insensível à ordem
  // — se usasse a ordem do DOM, ordenar A–Z mudaria a assinatura e a ordem
  // original se perderia ao voltar para "Recentes".
  const sig = cards.map((c) => c.dataset.albumId || '').sort().join('|');
  if (sig !== _discoCardIdsSig) {
    _discoCardIdsSig = sig;
    _discoRecentesOrder = new Map(cards.map((c, i) => [String(c.dataset.albumId), i]));
  }

  // Teclado: Tab alcança cada álbum; Enter/Espaço abre; ←/→ navegam entre cards.
  cards.forEach((card) => {
    if (card.dataset.discoBound === '1') return;
    card.dataset.discoBound = '1';
    card.tabIndex = 0;
    card.setAttribute('role', 'link');
    const titleEl = card.querySelector('.spotify-card-title');
    card.setAttribute('aria-label', `Abrir álbum ${titleEl ? titleEl.textContent.trim() : ''}`);
    card.addEventListener('keydown', (e) => {
      const next = card.nextElementSibling;
      const prev = card.previousElementSibling;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        card.click();
      } else if (e.key === 'ArrowRight' && next && next.classList.contains('spotify-card')) {
        e.preventDefault();
        next.focus();
        next.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      } else if (e.key === 'ArrowLeft' && prev && prev.classList.contains('spotify-card')) {
        e.preventDefault();
        prev.focus();
        prev.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
    });
  });

  // Busca (ignora acentos: "musica" encontra "Música").
  const rawQ = (SITE.disco.q || '').trim();
  const q = discoNormalize(rawQ);
  let visible = 0;
  cards.forEach((card) => {
    const titleEl = card.querySelector('.spotify-card-title');
    const hit = !q || discoNormalize(titleEl ? titleEl.textContent : '').includes(q);
    // O CSS do carrossel usa display:flex !important — o display:none do card
    // também precisa de !important via style.setProperty para vencer.
    if (hit) {
      if (card.style.getPropertyPriority('display')) card.style.removeProperty('display');
      visible++;
    } else {
      card.style.setProperty('display', 'none', 'important');
    }
  });

  // Ordenação: reordena os cards dentro do track.
  if (SITE.disco.sort === 'az' || SITE.disco.sort === 'za') {
    const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
    const titleOf = (card) => {
      const t = card.querySelector('.spotify-card-title');
      return t ? t.textContent.trim() : '';
    };
    const sorted = cards.slice().sort((a, b) => {
      const cmp = collator.compare(titleOf(a), titleOf(b));
      return SITE.disco.sort === 'az' ? cmp : -cmp;
    });
    sorted.forEach((card) => track.appendChild(card));
  } else {
    // "Recentes": restaura a ordem original da API.
    const restored = cards.slice().sort((a, b) =>
      (_discoRecentesOrder.get(String(a.dataset.albumId)) ?? 0)
      - (_discoRecentesOrder.get(String(b.dataset.albumId)) ?? 0)
    );
    restored.forEach((card) => track.appendChild(card));
  }

  // Contador e estado vazio da busca.
  const singular = cards.length === 1 ? 'álbum' : 'álbuns';
  if (countEl) countEl.textContent = q
    ? `${visible} de ${cards.length} ${singular}`
    : `${cards.length} ${singular}`;
  if (emptyEl) {
    const none = cards.length > 0 && visible === 0;
    emptyEl.hidden = !none;
    if (none) emptyEl.textContent = `Nenhum álbum encontrado para “${rawQ}”.`;
  }
  if (searchClear) searchClear.hidden = !rawQ;

  // Modo grade ("Ver todos"): mesma lista, exibida em colunas.
  const isGrid = SITE.disco.view === 'grid';
  section.classList.toggle('disco-grid-mode', isGrid);
  const toggleLabel = section.querySelector('[data-disco-toggle-label]');
  if (toggleLabel) toggleLabel.textContent = isGrid ? 'Ver menos' : 'Ver todos';
  const toggleBtn = section.querySelector('#discoToggle');
  if (toggleBtn) toggleBtn.setAttribute('aria-pressed', String(isGrid));

  // Troca de busca/ordenação: volta ao início do carrossel.
  const changed = _discoLastApplied.q !== rawQ
    || _discoLastApplied.sort !== SITE.disco.sort
    || _discoLastApplied.view !== SITE.disco.view;
  if (changed && !isGrid) track.scrollLeft = 0;
  _discoLastApplied = { q: rawQ, sort: SITE.disco.sort, view: SITE.disco.view };

  // Setas do carrossel podem ficar desatualizadas após esconder/mostrar cards.
  track.dispatchEvent(new Event('scroll'));

  // Arrastar com o mouse (desktop) — só faz efeito no modo carrossel.
  enableDragScroll(track);
}

function initDiscoNav() {
  const section = document.getElementById('secao-lancamentos');
  if (!section) return;
  // Sempre reaplica (re-render do catálogo muda os cards); bind só 1×.
  if (section.dataset.discoNavBound !== '1') {
    section.dataset.discoNavBound = '1';

    const searchInput = document.getElementById('discoSearch');
    const searchClear = document.getElementById('discoSearchClear');
    const toggleBtn = document.getElementById('discoToggle');

    if (searchInput) {
      searchInput.addEventListener('input', debounce(() => {
        SITE.disco.q = searchInput.value;
        applyDiscoNav();
      }, 200));
    }
    if (searchClear) {
      searchClear.addEventListener('click', () => {
        SITE.disco.q = '';
        if (searchInput) { searchInput.value = ''; searchInput.focus(); }
        applyDiscoNav();
      });
    }
    section.querySelectorAll('[data-disco-sort]').forEach((chip) => {
      chip.addEventListener('click', () => {
        SITE.disco.sort = chip.dataset.discoSort || 'recentes';
        section.querySelectorAll('[data-disco-sort]').forEach((c) => {
          const active = c === chip;
          c.classList.toggle('is-active', active);
          c.setAttribute('aria-pressed', String(active));
        });
        applyDiscoNav();
      });
    });
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        SITE.disco.view = SITE.disco.view === 'grid' ? 'carousel' : 'grid';
        applyDiscoNav();
      });
    }
  }
  applyDiscoNav();
}

function renderSpotifyCard(item, type = 'album') {
  const template = document.getElementById('templateCardAlbum');
  if (!template) { console.warn('[site] Template de card não encontrado no HTML'); return ''; }
  const cloneNode = template.firstElementChild.cloneNode(true);
  let albumId, cover, title, subtitle, trackIndex;
  if (type === 'track') {
    albumId = item.albumId;
    const album = findAlbum(albumId);
    const track = findTrackByIndex(albumId, item.trackIndex);
    if (!album || !track) return '';
    cover = track.coverUrl || album.coverUrl;
    title = track.title;
    subtitle = `Joseph Matthos · ${album.title}`;
    trackIndex = item.trackIndex;
  } else {
    albumId = item.id || item.albumId;
    cover = item.coverUrl;
    title = item.title;
    subtitle = `Joseph Matthos · 0 faixas`;
    trackIndex = 0;
  }
  cloneNode.dataset.albumId = albumId;
  cloneNode.dataset.trackIndex = trackIndex;
  const img = cloneNode.querySelector('img');
  if (img) { img.src = safeMediaUrl(cover) || 'assets/img/tema.webp'; img.alt = title; }
  const titleEl = cloneNode.querySelector('.spotify-card-title');
  if (titleEl) titleEl.textContent = title;
  const subEl = cloneNode.querySelector('.spotify-card-sub');
  if (subEl) subEl.textContent = subtitle;
  return cloneNode.outerHTML;
}

function bindSpotifyCards(container) {
  container.querySelectorAll('[data-spotify-card]').forEach((card) => {
    if (card.dataset.bound === '1') return;
    card.dataset.bound = '1';
    const albumId = card.dataset.albumId;
    const trackId = card.dataset.trackId;
    const trackIndex = Number(card.dataset.trackIndex);
    const playBtn = card.querySelector('[data-spotify-play]');
    if (playBtn) {
      playBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openExpandedPlayer(albumId, trackId || trackIndex); });
    }
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-spotify-play]')) return;
      if (e.target.closest('[data-action="like-track"]')) return;
      if (e.target.closest('[data-action="share-track"]')) return;
      if (e.target.closest('[data-action="open-rent"]')) return;
      e.preventDefault(); e.stopPropagation();
      const album = findAlbum(albumId);
      if (album) {
        const tracks = resolveAlbumTracks(album);
        if (tracks.length > 0 && tracks[0].id) {
          window.location.href = `/player.html?id=${encodeURIComponent(tracks[0].id)}`;
        }
      }
    });
  });
}

function renderPlans() {
  const grid = document.getElementById('plansGrid');
  if (!grid) return;
  const plans = SITE.content?.planos?.plans || [];
  const currentPlan = SITE.user?.plan || 'free';
  const userIsPremium = currentPlan === 'premium' || currentPlan === 'anual';
  // CAT-07 (05/12/2026 — "R$ 0 nos planos"): preço de plano pago SEM dado da
  // API é exibido como "—" (nunca "R$ 0", que parecia plano grátis). Quando a
  // causa é indisponibilidade (API fora/plansError), um banner com botão
  // "Tentar novamente" explica e oferece ação imediata.
  const plansUnavailable = SITE._plansUnavailable === true;
  const banner = plansUnavailable
    ? '<div class="plans-unavailable-banner"><span>⚠ Não foi possível carregar os preços agora.</span>'
      + '<button type="button" class="btn btn-outline" data-retry-plans>Tentar novamente</button></div>'
    : '';
  grid.innerHTML = banner + plans.map((p) => {
    let priceInfo = SITE.plans[p.id];
    if (!priceInfo && (p.id === 'premium' || p.id === 'anual')) {
      const foundId = Object.keys(SITE.plans).find((id) => SITE.plans[id].kind === p.id);
      if (foundId) priceInfo = SITE.plans[foundId];
    }
    priceInfo = priceInfo || {};
    const cents = Number(priceInfo.priceCents) || 0;
    // P-04 (auditoria 03/12/2026): a API devolve intervalUnit/intervalCount —
    // o campo "interval" não existe e o sufixo "/mês"/"/ano" dependia só do
    // nome do plano. Agora deriva o tipo também do intervalo.
    const intervalUnit = priceInfo.intervalUnit || priceInfo.interval;
    const kindFromInterval = intervalUnit === 'month' ? 'premium' : intervalUnit === 'year' ? 'anual' : null;
    const planKind = priceInfo.kind || kindFromInterval || (p.id === 'premium' || p.id === 'anual' ? p.id : null);
    const available = priceInfo.available !== false && (p.id === 'free' || cents > 0);
    const isFreePlan = p.id === 'free';
    const priceMissing = !isFreePlan && !(cents > 0);
    const priceText = cents > 0 ? formatPrice(cents / 100) : (isFreePlan ? 'R$ 0' : '—');
    const suffixText = planKind === 'premium' || intervalUnit === 'month' ? '/mês' : planKind === 'anual' || intervalUnit === 'year' ? '/ano' : '';
    const isCurrent = SITE.user && (currentPlan === p.id || currentPlan === planKind);
    const isPaidPlan = planKind === 'premium' || planKind === 'anual' || p.id === 'premium' || p.id === 'anual';
    const isManageView = userIsPremium && isPaidPlan;
    let ctaText = p.cta; let disabled = p.disabled; let dataAttrs = `data-plan="${esc(p.id)}"`;
    if (isCurrent && isManageView) { ctaText = 'Gerenciar assinatura'; disabled = false; dataAttrs = 'data-manage="true"'; }
    else if (isCurrent) { ctaText = 'Plano atual'; disabled = true; dataAttrs = ''; }
    else if (isManageView) { ctaText = 'Mudar para este plano'; disabled = false; }
    else if (!available) { ctaText = 'Pagamento indisponível'; disabled = true; dataAttrs = ''; }
    return `<div class="plan-card ${p.featured ? 'featured' : ''} ${isCurrent ? 'is-current' : ''}">
      ${p.badge ? `<div class="plan-badge">${esc(p.badge)}</div>` : ''}
      <div class="plan-name">${esc(p.name)}</div>
      <div class="plan-price">${esc(priceText)}${priceMissing ? '<small class="plan-price-missing">preço não carregado</small>' : `<small>${esc(suffixText)}</small>`}</div>
      <p class="plan-desc">${esc(p.desc)}</p>
      <ul class="plan-features">${(p.features || []).map((f) => `<li class="${f.ok ? '' : 'no'}">${esc(f.text)}</li>`).join('')}</ul>
      <button class="btn ${p.featured ? 'btn-primary' : 'btn-outline'} btn-block" ${disabled ? 'disabled style="opacity:0.6;cursor:default;"' : dataAttrs}>${esc(ctaText)}</button>
    </div>`;
  }).join('');
  grid.querySelectorAll('[data-plan]').forEach((btn) => {
    if (btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => subscribe(btn.dataset.plan));
  });
  grid.querySelectorAll('[data-manage]').forEach((btn) => {
    if (btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => { closeModal('plansModal'); openManageModal(); });
  });
  // CAT-07: botão "Tentar novamente" do banner de preços indisponíveis.
  grid.querySelectorAll('[data-retry-plans]').forEach((btn) => {
    if (btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Recarregando...';
      await retryCatalogNow();
      renderPlans();
    });
  });
}

function renderDiscography() {
  const container = document.getElementById('discographyContainer');
  if (!container) return;
  const albums = SITE.albums || [];
  const filtered = SITE.filter === 'all' ? albums : albums.filter((a) => a.type === SITE.filter);
  const q = (SITE.shopSearch || '').trim().toLowerCase();
  const visible = q ? filtered.filter((album) => {
    const albumTracks = resolveAlbumTracks(album);
    const matchAlbum = (album.title || '').toLowerCase().includes(q);
    const matchTrack = albumTracks.some((t) => (t.title || '').toLowerCase().includes(q));
    return matchAlbum || matchTrack;
  }) : filtered;
  if (!visible.length) { container.innerHTML = '<p class="album-empty">Nada encontrado neste filtro.</p>'; return; }
  container.innerHTML = `<div class="album-grid">${visible.map((album) => {
    const coverImg = album.coverImage || album.coverUrl;
    const cover = coverImg ? `<img src="${esc(safeMediaUrl(coverImg))}" alt="${esc(album.title)}" loading="lazy">` : `<span class="card-initials">${esc(album.coverInitials || album.cover || '♪')}</span>`;
    const yearLabel = album.year ? ` • ${esc(album.year)}` : '';
    const typeLabel = (album.type || 'Álbum').toString();
    return `<div class="album-card" data-album="${esc(album.id)}" data-action="open-album" role="button" tabindex="0" aria-label="Abrir álbum ${esc(album.title)}"><div class="album-card__cover">${cover}</div><div class="album-card__title">${esc(album.title)}</div><div class="album-card__meta">${esc(typeLabel)}${yearLabel}</div></div>`;
  }).join('')}</div>`;
}

function renderTrackCard(album, track, displayIndex = null) {
  const realIndex = Number(track.trackNumber ?? track.trackIndex) || 0;
  const info = trackInfo(album.id, track.id);
  const priceCents = info && Number.isFinite(info.priceCents) ? info.priceCents : 0;
  const hasPriceInfo = !!info && priceCents > 0;
  const forSale = info ? info.forSale !== false && hasPriceInfo : false;
  const premium = isPremium();
  const rented = isRented(album.id, realIndex);
  const locked = isLocked(album.id, realIndex);
  const identity = `${album.id}:${track.id}`;
  const isPlaying = currentTrackIdentity && currentTrackIdentity.identity === identity;
  const isLiked = localStorage.getItem(`jm_like_${album.id}_${realIndex}`) === '1';
  const featMatch = String(track.title || '').match(/\(feat\.?\s*([^)]+)\)/i);
  const feat = featMatch ? featMatch[1].trim() : null;
  const artistLine = feat ? `Joseph Matthos, ${esc(feat)}` : 'Joseph Matthos';
  const stateHTML = premium ? '<span class="track-state">✓ Premium</span>' : rented ? '<span class="track-state">✓ Sua</span>' : locked ? '<span class="track-state">🔒</span>' : '';
  const rentBtn = (premium || rented || !forSale) ? '' : `<button class="track-action-btn buy" type="button" data-action="open-rent" data-album="${esc(album.id)}" data-track-index="${realIndex}" title="Alugar">🎫</button>`;
  const numberHTML = displayIndex !== null ? `<span class="track-index">${isPlaying ? '▶' : displayIndex}</span>` : '';
  return `<div class="discography-track-card ${isPlaying ? 'playing' : ''}" data-album="${esc(album.id)}" data-track-id="${esc(track.id)}" data-track-index="${realIndex}" data-identity="${esc(identity)}" data-action="open-player">${numberHTML}<span class="track-info"><span class="track-title">${esc(track.title)}</span><span class="track-artist-line">${artistLine}</span></span><span class="track-actions"><button class="track-action-btn like ${isLiked ? 'liked' : ''}" type="button" data-action="like-track" data-album="${esc(album.id)}" data-track-index="${realIndex}" title="${isLiked ? 'Remover dos curtidos' : 'Curtir'}" aria-label="Curtir" aria-pressed="${isLiked ? 'true' : 'false'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></button><button class="track-action-btn share" type="button" data-action="share-track" data-album="${esc(album.id)}" data-track-index="${realIndex}" title="Compartilhar" aria-label="Compartilhar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z"/></svg></button>${rentBtn}<span class="track-duration">${esc(track.duration || '—')}</span><button class="track-action-btn more" type="button" data-action="track-more" data-album="${esc(album.id)}" data-track-index="${realIndex}" title="Mais opções" aria-label="Mais opções"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>${stateHTML}</span></div>`;
}

function renderPlaylists() {
  const grid = document.getElementById('playlistsGrid');
  if (!grid) return;
  const playlists = Array.isArray(SITE.content?.playlists) ? SITE.content.playlists : [];
  if (!playlists.length) { grid.innerHTML = ''; return; }
  grid.innerHTML = playlists.map((playlist, index) => {
    const tracks = resolvePlaylistTracks(playlist);
    return `<div class="playlist-card" role="button" tabindex="0" data-action="open-playlist" data-playlist-index="${index}"><span class="playlist-cover">${esc(playlist.cover || '♪')}</span><span class="playlist-info"><strong>${esc(playlist.title || 'Playlist')}</strong><small>${esc(playlist.description || '')}</small><em>${tracks.length} faixa${tracks.length === 1 ? '' : 's'}</em></span><span class="playlist-play">▶</span></div>`;
  }).join('');
}

function resolvePlaylistTracks(playlist) {
  if (!playlist || !Array.isArray(playlist.tracks)) {
    return [];
  }

  const indexById = new Map();
  const indexByAlbumAndTrack = new Map();

  for (const album of SITE.albums || []) {
    if (!album?.id) continue;

    for (const track of resolveAlbumTracks(album)) {
      if (!track || track.id == null) continue;

      const entry = {
        album,
        track,
        trackIndex: Number(track.trackNumber ?? track.trackIndex)
      };

      indexById.set(String(track.id), entry);

      if (Number.isInteger(entry.trackIndex)) {
        indexByAlbumAndTrack.set(
          `${album.id}:${entry.trackIndex}`,
          entry
        );
      }
    }
  }

  const result = [];
  const seen = new Set();

  for (const ref of playlist.tracks) {
    let entry = null;

    if (ref && typeof ref === 'object') {
      const trackId = ref.trackId ?? ref.id;
      if (trackId != null) {
        entry = indexById.get(String(trackId)) || null;
      }
      if (!entry && ref.albumId != null) {
        const idx = ref.trackIndex ?? ref.trackNumber;
        if (idx != null) {
          entry = indexByAlbumAndTrack.get(`${ref.albumId}:${idx}`) || null;
        }
      }
    } else if (typeof ref === 'string' || typeof ref === 'number') {
      const value = String(ref).trim();
      entry = indexById.get(value) || null;
      if (!entry && value.includes(':')) {
        entry = indexByAlbumAndTrack.get(value) || null;
      }
    }

    if (!entry) continue;

    const key = String(entry.track.id);
    if (seen.has(key)) continue;

    seen.add(key);
    result.push(entry);
  }

  return result;
}

// ─────────────────────────────────────────────────────────────
// MODAL DE ÁLBUM (REDIRECIONA PARA O PLAYER)
// ─────────────────────────────────────────────────────────────
function openAlbumModal(albumId) {
  const album = findAlbum(albumId);
  if (!album) { console.warn('[album] não encontrado:', albumId); return; }
  const tracks = resolveAlbumTracks(album);
  if (tracks.length > 0 && tracks[0].id) {
    window.location.href = `/player.html?id=${encodeURIComponent(tracks[0].id)}`;
  }
}

function closeAlbumModal() {
  const modal = document.getElementById('albumModal');
  if (!modal) return;
  modal.classList.remove('open');
  document.body.classList.remove('modal-open');
}

// ─────────────────────────────────────────────────────────────
// MENU DE MAIS OPÇÕES (ÍCONES DA LISTA)
// ─────────────────────────────────────────────────────────────
function openTrackMoreMenu(albumId, trackIndex, anchorEl) {
  document.getElementById('trackMoreMenu')?.remove();
  const album = findAlbum(albumId);
  const track = findTrackByIndex(albumId, trackIndex);
  if (!album || !track) return;
  const isLiked = localStorage.getItem(`jm_like_${albumId}_${trackIndex}`) === '1';
  const menu = document.createElement('div');
  menu.id = 'trackMoreMenu';
  menu.className = 'track-more-menu';
  menu.innerHTML = `<button type="button" data-menu-action="like"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" fill="${isLiked ? '#1DB954' : 'none'}" stroke="${isLiked ? '#1DB954' : 'currentColor'}" stroke-width="2"/></svg><span>${isLiked ? 'Remover dos curtidos' : 'Curtir'}</span></button><button type="button" data-menu-action="share"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z"/></svg><span>Compartilhar</span></button>${isLocked(albumId, trackIndex) ? `<button type="button" data-menu-action="rent"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M20 12c0-1.1.9-2 2-2V6c0-1.1-.9-2-2-2H4c-1.1 0-1.99.9-1.99 2v4c1.1 0 1.99.9 1.99 2s-.89 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2zm-4.42 4.8L13 14.62V17h-2v-6h2v2.38l2.58-2.18 1.42 1.4L14.42 15l2.58 2.4-1.42 1.4z"/></svg><span>Alugar</span></button>` : ''}<button type="button" data-menu-action="copy-link"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z"/></svg><span>Copiar link</span></button>`;
  document.body.appendChild(menu);
  const rect = anchorEl.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const top = Math.min(rect.bottom + 6, window.innerHeight - menuRect.height - 10);
  const left = Math.min(rect.right - menuRect.width, window.innerWidth - menuRect.width - 10);
  menu.style.top = `${Math.max(10, top)}px`;
  menu.style.left = `${Math.max(10, left)}px`;
  const close = (ev) => { if (!menu.contains(ev.target) && ev.target !== anchorEl) { menu.remove(); document.removeEventListener('click', close); } };
  setTimeout(() => document.addEventListener('click', close), 0);
  menu.querySelectorAll('[data-menu-action]').forEach((btn) => {
    btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const act = btn.dataset.menuAction;
      if (act === 'like') {
        toggleLike(albumId, trackIndex, null);
        document.querySelectorAll(`[data-action="like-track"][data-album="${albumId}"][data-track-index="${trackIndex}"]`).forEach((el) => {
          const liked = localStorage.getItem(`jm_like_${albumId}_${trackIndex}`) === '1';
          el.classList.toggle('liked', liked);
          el.setAttribute('aria-pressed', liked ? 'true' : 'false');
        });
        if (currentTrackIdentity?.albumId === albumId && currentTrackIdentity?.trackIndex === trackIndex) updateExpandedLikeButton(track);
      } else if (act === 'share') shareTrack(albumId, trackIndex);
      else if (act === 'rent') openRentModal(albumId, trackIndex);
      else if (act === 'copy-link') {
        const url = `${location.origin}${location.pathname}#album-${albumId}`;
        try { await navigator.clipboard.writeText(url); toast('Link copiado!'); } catch { alert('Não foi possível copiar.'); }
      }
      menu.remove();
    });
  });
}

function openRentModal(albumId, trackIndex) {
  const album = findAlbum(albumId);
  const track = findTrackByIndex(albumId, trackIndex);
  if (!album) { toast('Álbum indisponível.', '⚠'); return; }
  if (isPremium()) { toast('Você já é Premium — ouça sem alugar.', '✓'); return; }
  const realIndex = track ? (Number(track.trackNumber ?? track.trackIndex) || 0) : 0;
  const trackRented = track && isRented(albumId, realIndex);
  const albumRented = SITE.rentals.some((r) => r.trackKey === `album:${albumId}` && new Date(r.expiresAt).getTime() > Date.now());
  if (albumRented) { toast('Você já alugou este álbum.', '✓'); return; }
  const initialKind = (track && !trackRented) ? 'track' : 'album';
  // P-03: trackId explícito no contexto — rentalPlansFor() filtra os
  // produtos de aluguel pela faixa/álbum exibidos no modal.
  _rentContext = { albumId, trackIndex: realIndex, trackId: track ? track.id : null, kind: initialKind, planId: null };
  const titleEl = document.getElementById('rentModalTitle');
  if (titleEl) titleEl.innerHTML = `Alugar <span class="gold">${initialKind === 'track' ? 'faixa' : 'álbum'}</span>`;
  const subEl = document.getElementById('rentModalSub');
  if (subEl) subEl.textContent = 'Escolha por quanto tempo quer ouvir.';
  let tabsEl = document.querySelector('#rentModal .rent-tabs');
  if (!tabsEl) {
    const infoEl = document.querySelector('#rentModal .rent-track-info');
    if (infoEl && infoEl.parentNode) {
      tabsEl = document.createElement('div');
      tabsEl.className = 'rent-tabs';
      tabsEl.setAttribute('role', 'tablist');
      tabsEl.innerHTML = `<button class="rent-tab" data-rent-kind="track" role="tab" aria-selected="false">Faixa</button><button class="rent-tab" data-rent-kind="album" role="tab" aria-selected="false">Álbum inteiro</button>`;
      infoEl.parentNode.insertBefore(tabsEl, infoEl);
    }
  }
  if (tabsEl) {
    const tabs = tabsEl.querySelectorAll('.rent-tab');
    tabs.forEach((tab) => {
      const isActive = tab.dataset.rentKind === initialKind;
      tab.classList.toggle('active', isActive);
      tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
      tab.disabled = tab.dataset.rentKind === 'track' && (!track || trackRented);
      if (tab.dataset.bound === '1') return;
      tab.dataset.bound = '1';
      tab.addEventListener('click', () => {
        if (tab.disabled) return;
        const newKind = tab.dataset.rentKind;
        _rentContext.kind = newKind;
        _rentContext.planId = null;
        tabs.forEach((t) => { const active = t.dataset.rentKind === newKind; t.classList.toggle('active', active); t.setAttribute('aria-selected', active ? 'true' : 'false'); });
        updateRentHeader(newKind); renderRentOptions(newKind);
      });
    });
  }
  const cover = document.getElementById('rentTrackCover');
  if (cover) {
    cover.innerHTML = ''; cover.style.backgroundImage = '';
    const safeCover = safeMediaUrl(album.coverImage || album.coverUrl);
    if (safeCover) { const img = document.createElement('img'); img.src = safeCover; img.alt = album.title || 'Capa'; cover.appendChild(img); }
    else cover.textContent = album.coverInitials || album.cover || '♪';
  }
  updateRentHeader(initialKind);
  renderRentOptions(initialKind);
  const errEl = document.getElementById('rentError');
  if (errEl) errEl.textContent = '';
  openModal('rentModal');
}

function updateRentHeader(kind) {
  const album = findAlbum(_rentContext.albumId);
  const track = findTrackByIndex(_rentContext.albumId, _rentContext.trackIndex);
  if (!album) return;
  const titleEl = document.getElementById('rentModalTitle');
  if (titleEl) titleEl.innerHTML = `Alugar <span class="gold">${kind === 'track' ? 'faixa' : 'álbum'}</span>`;
  const titleText = document.getElementById('rentTrackTitle');
  if (titleText) titleText.textContent = kind === 'track' ? (track?.title || '—') : album.title;
  const albumText = document.getElementById('rentTrackAlbum');
  if (albumText) albumText.textContent = kind === 'track' ? `${album.title}${track?.duration ? ' · ' + track.duration : ''}` : `Acesso a todas as faixas do álbum`;
}

function renderRentOptions(kind) {
  const optionsEl = document.getElementById('rentOptions');
  if (!optionsEl) return;
  // P-03: apenas os planos do item aberto (faixa ou álbum) — nunca o pool global.
  const plans = rentalPlansFor(kind);
  const targetLabel = kind === 'track' ? 'para esta faixa' : 'para este álbum';
  if (!plans.length) { optionsEl.innerHTML = `<p class="hint" style="color:var(--warning,#f0a100);text-align:center;padding:1rem;">Aluguel indisponível ${targetLabel}. Considere assinar o Premium.</p>`; return; }
  const hasAny = plans.some((p) => p.available);
  if (!hasAny) { optionsEl.innerHTML = `<p class="hint" style="color:var(--warning,#f0a100);text-align:center;padding:1rem;">Aluguel temporariamente indisponível ${targetLabel}.</p>`; return; }
  if (!_rentContext.planId || !plans.find((p) => p.id === _rentContext.planId)) {
    const popular = plans.find((p) => p.popular) || plans.find((p) => p.days === 3) || plans[0];
    _rentContext.planId = popular?.id || null;
  }
  optionsEl.innerHTML = plans.map((p) => {
    const disabled = !p.available;
    const selected = p.id === _rentContext.planId;
    const priceText = p.available ? esc(formatPrice(p.price)) : '<span style="color:var(--text-dim);font-size:0.85rem;">Indisponível</span>';
    // Tag "Mais popular" só quando o produto está marcado como popular no
    // banco — antes, qualquer plano de 3 dias ganhava a tag (múltiplas
    // tags incoerentes no mesmo modal).
    const showPopular = p.popular === true;
    return `<label class="rent-option ${selected ? 'selected' : ''} ${disabled ? 'disabled' : ''}" data-plan="${esc(p.id)}" ${disabled ? 'style="opacity:0.5;cursor:not-allowed;"' : ''}><input type="radio" name="rent-plan" value="${esc(p.id)}" ${selected ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span><span class="rent-option-label">${esc(p.label)}</span><span class="rent-option-sub">Acesso por ${p.days} dia${p.days > 1 ? 's' : ''}</span></span><span class="rent-option-price">${priceText}</span>${showPopular && p.available ? '<span class="popular-tag">Mais popular</span>' : ''}</label>`;
  }).join('');
  optionsEl.querySelectorAll('input[name="rent-plan"]:not(:disabled)').forEach((radio) => {
    radio.addEventListener('change', () => {
      _rentContext.planId = radio.value;
      optionsEl.querySelectorAll('.rent-option').forEach((opt) => { opt.classList.toggle('selected', opt.dataset.plan === radio.value); });
    });
  });
}

let _rentCheckoutInFlight = false;
let _subscriptionCheckoutInFlight = false;

function getCheckoutAttemptKey(scope, fingerprint) {
  const storageKey = `jm:checkout:${scope}:${fingerprint}`;
  const now = Date.now();
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
    if (saved && typeof saved.key === 'string' && Number(saved.createdAt) > now - 15 * 60 * 1000) {
      return saved.key;
    }
  } catch {}

  const key = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `jm-${now}-${Math.random().toString(36).slice(2, 14)}`;
  try { sessionStorage.setItem(storageKey, JSON.stringify({ key, createdAt: now })); } catch {}
  return key;
}

function clearCheckoutAttemptKey(scope, fingerprint) {
  try { sessionStorage.removeItem(`jm:checkout:${scope}:${fingerprint}`); } catch {}
}

async function confirmRent(e) {
  if (e) e.preventDefault();
  if (_rentCheckoutInFlight) return;
  const errEl = document.getElementById('rentError');
  if (!SITE.user) { closeModal('rentModal'); toast('Entre na sua conta para alugar.', 'ℹ'); openModal('loginModal'); return; }
  if (!_rentContext.albumId || !_rentContext.planId) { if (errEl) errEl.textContent = 'Escolha um período.'; return; }
  // P-03: busca o plano selecionado APENAS entre os planos do item aberto
  // — evita enviar ao backend um planId de outra faixa (que resultaria em
  // 404 "Produto de aluguel não encontrado para este item").
  const plans = rentalPlansFor(_rentContext.kind);
  const selected = plans.find((p) => p.id === _rentContext.planId);
  if (!selected || !selected.available) { if (errEl) errEl.textContent = 'Período indisponível. Escolha outro.'; return; }
  const fingerprint = `${SITE.user.id || SITE.user.email || 'user'}:${_rentContext.albumId}:${_rentContext.kind}:${_rentContext.trackIndex ?? 'album'}:${_rentContext.planId}`;
  const idempotencyKey = getCheckoutAttemptKey('rental', fingerprint);
  _rentCheckoutInFlight = true;
  try {
    if (errEl) errEl.textContent = 'Abrindo checkout...';
    const r = await fetch('/api/payments?type=rental', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ albumId: _rentContext.albumId, trackIndex: _rentContext.kind === 'track' ? _rentContext.trackIndex : null, planId: _rentContext.planId, kind: _rentContext.kind, idempotencyKey })
    });
    const json = await r.json();
    if (!r.ok || !json.ok || !json.checkoutUrl) {
      if (!['CHECKOUT_IN_PROGRESS', 'IDEMPOTENCY_CONFLICT'].includes(json.code)) {
        clearCheckoutAttemptKey('rental', fingerprint);
      }
      if (errEl) errEl.textContent = json.error || 'Não foi possível iniciar o pagamento.';
      return;
    }
    window.location.assign(json.checkoutUrl);
  } catch (err) {
    console.error('[rent]', err);
    // Mantém a chave em falha de rede: a próxima tentativa poderá recuperar
    // o checkout caso o servidor tenha concluído a criação.
    if (errEl) errEl.textContent = 'Gateway de pagamento indisponível.';
  } finally {
    _rentCheckoutInFlight = false;
  }
}

async function subscribe(planId) {
  if (_subscriptionCheckoutInFlight) return;
  if (!SITE.user) { toast('Crie uma conta para assinar.', 'ℹ'); openModal('signupModal'); return; }
  let planInfo = SITE.plans[planId];
  if (!planInfo && (planId === 'premium' || planId === 'anual')) {
    const foundId = Object.keys(SITE.plans).find((id) => SITE.plans[id].kind === planId);
    if (foundId) planInfo = SITE.plans[foundId];
  }
  const planKind = planInfo?.kind || (planId === 'premium' || planId === 'anual' ? planId : null);
  const currentPlan = SITE.user.plan;
  const backendPlanId = planInfo?.id || planId;
  if (currentPlan === backendPlanId || (planKind && currentPlan === planKind)) { closeModal('plansModal'); openManageModal(); return; }
  const currentIsPremium = ['premium', 'anual'].includes(currentPlan);
  const wantsPaid = planKind === 'premium' || planKind === 'anual' || ['premium', 'anual'].includes(planId);
  if (currentIsPremium && wantsPaid) { toast('Você já tem uma assinatura ativa.', 'ℹ'); closeModal('plansModal'); openManageModal(); return; }
  if (planInfo && planInfo.available === false) { toast('Pagamento indisponível para este plano.', '⚠'); return; }
  const fingerprint = `${SITE.user.id || SITE.user.email || 'user'}:${backendPlanId}`;
  const idempotencyKey = getCheckoutAttemptKey('subscription', fingerprint);
  _subscriptionCheckoutInFlight = true;
  try {
    toast('Abrindo checkout seguro...', '✦');
    const r = await fetch('/api/payments?type=subscription', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: backendPlanId, idempotencyKey })
    });
    const json = await r.json();
    if (!r.ok || !json.ok || !json.checkoutUrl) {
      if (!['CHECKOUT_IN_PROGRESS', 'IDEMPOTENCY_CONFLICT'].includes(json.code)) {
        clearCheckoutAttemptKey('subscription', fingerprint);
      }
      if (r.status === 409 && json.code !== 'CHECKOUT_IN_PROGRESS' && json.code !== 'IDEMPOTENCY_CONFLICT') { toast(json.error || 'Você já tem uma assinatura ativa.', 'ℹ'); closeModal('plansModal'); openManageModal(); return; }
      toast(json.error || 'Pagamento indisponível.', '⚠'); return;
    }
    window.location.assign(json.checkoutUrl);
  } catch (err) {
    console.error('[subscribe]', err);
    toast('Gateway de pagamento indisponível.', '⚠');
  } finally {
    _subscriptionCheckoutInFlight = false;
  }
}

async function openManageModal() {
  if (!SITE.user) { openModal('loginModal'); return; }
  document.getElementById('manageSubscriptionModal')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'manageSubscriptionModal';
  overlay.className = 'modal-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = `<div class="modal"><button class="modal-close" data-close-manage aria-label="Fechar modal">×</button><h2>Gerenciar <span style="color:var(--accent);">assinatura</span></h2><p class="sub">Veja e gerencie sua assinatura Premium.</p><div id="manageContent"><div class="admin-loading">Carregando…</div></div></div>`;
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
  const closeManage = () => { overlay.remove(); document.body.style.overflow = ''; };
  overlay.querySelector('[data-close-manage]').addEventListener('click', closeManage);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeManage(); });
  const content = overlay.querySelector('#manageContent');
  try {
    const r = await fetch('/api/payments?type=manage', { credentials: 'same-origin', cache: 'no-store' });
    const json = await r.json();
    if (!r.ok || !json.ok) { content.innerHTML = `<p style="color:var(--danger);text-align:center;padding:1rem;">${esc(json.error || 'Erro ao carregar.')}</p>`; return; }
    if (!json.subscription) {
      content.innerHTML = `<p class="hint" style="color:var(--text-dim);text-align:center;padding:1rem 0;">Você não tem assinatura ativa.</p><button class="btn btn-primary btn-block" id="manageSubscribeBtn">Assinar Premium</button>`;
      overlay.querySelector('#manageSubscribeBtn')?.addEventListener('click', () => { closeManage(); openModal('plansModal'); });
      return;
    }
    const sub = json.subscription;
    const planLabel = sub.plan === 'anual' ? 'Premium Anual' : 'Premium Mensal';
    const statusLabel = { authorized: 'Ativa', trialing: 'Período de teste', canceled: 'Cancelada', paused: 'Pausada', pending: 'Pendente' }[sub.status] || sub.status;
    const fmt = (iso) => { if (!iso) return '—'; try { return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' }); } catch { return '—'; } };
    const isActive = ['authorized', 'trialing'].includes(sub.status);
    content.innerHTML = `<div class="admin-card" style="padding:1rem;margin-bottom:1rem;"><div style="font-size:0.7rem;letter-spacing:0.1em;text-transform:uppercase;color:var(--text-dim);font-weight:600;margin-bottom:0.4rem;">Plano</div><div style="font-family:var(--font-serif);font-size:1.4rem;font-weight:700;color:var(--accent);">${esc(planLabel)}</div><div style="font-size:0.85rem;color:var(--text-dim);margin-top:0.3rem;">Status: <strong style="color:${isActive ? 'var(--success)' : 'var(--danger)'};">${esc(statusLabel)}</strong></div></div><div style="display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin-bottom:1rem;"><div style="background:var(--card);border:1px solid var(--border);border-radius:12px;padding:0.9rem;"><div style="font-size:0.7rem;text-transform:uppercase;color:var(--text-dim);font-weight:600;margin-bottom:0.3rem;">Início</div><div style="font-size:0.9rem;color:var(--text);">${esc(fmt(sub.startedAt || sub.createdAt))}</div></div><div style="background:var(--card);border:1px solid var(--border);border-radius:12px;padding:0.9rem;"><div style="font-size:0.7rem;text-transform:uppercase;color:var(--text-dim);font-weight:600;margin-bottom:0.3rem;">${sub.status === 'canceled' ? 'Cancelada em' : 'Próxima cobrança'}</div><div style="font-size:0.9rem;color:var(--text);">${esc(fmt(sub.canceledAt || sub.currentPeriodEnd))}</div></div></div>${isActive ? `<button class="btn btn-outline btn-block" id="cancelSubBtn" style="border-color:var(--danger);color:var(--danger);">Cancelar assinatura</button><p class="hint" style="color:var(--text-dim);font-size:0.75rem;text-align:center;margin-top:0.8rem;">Você mantém acesso até ${esc(fmt(sub.currentPeriodEnd))}.</p>` : `<button class="btn btn-primary btn-block" id="renewSubBtn">Reativar assinatura</button>`}`;
    overlay.querySelector('#cancelSubBtn')?.addEventListener('click', async () => {
      if (!confirm('Cancelar assinatura?')) return;
      const btn = overlay.querySelector('#cancelSubBtn');
      btn.disabled = true; btn.textContent = 'Cancelando…';
      try {
        const cr = await fetch('/api/payments?type=manage', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancel' }) });
        const cjson = await cr.json();
        if (!cr.ok || !cjson.ok) { toast(cjson.error || 'Falha ao cancelar.', '⚠'); btn.disabled = false; btn.textContent = 'Cancelar assinatura'; return; }
        toast(cjson.message || 'Assinatura cancelada.', '✓');
        closeManage(); await loadUser(); updateAuthUI(); renderPlans(); renderSpotifySections(); initCarousels();
      } catch (err) { console.error('[manage] cancel:', err); toast('Erro ao cancelar.', '⚠'); btn.disabled = false; btn.textContent = 'Cancelar assinatura'; }
    });
    overlay.querySelector('#renewSubBtn')?.addEventListener('click', () => { closeManage(); openModal('plansModal'); });
  } catch (err) { console.error('[manage] erro:', err); content.innerHTML = `<p style="color:var(--danger);text-align:center;padding:1rem;">Erro ao carregar dados.</p>`; }
}

function bindGlobalEvents() {
  // Corrigido para não engolir cliques em botões
  document.addEventListener('click', (e) => {
    const card = e.target.closest('[data-action="open-album"]');
    if (!card) return;
    
    if (e.target.closest('button')) return; 
    if (e.target.closest('a')) return;
    if (e.target.closest('[data-action="play-album"]')) return;
    if (e.target.closest('[data-action="open-rent"]')) return;
    if (e.target.closest('[data-action="open-plans"]')) return;
    if (e.target.closest('[data-action="like-track"]')) return;
    if (e.target.closest('[data-action="share-track"]')) return;
    if (e.target.closest('[data-action="track-more"]')) return;

    e.preventDefault(); 
    e.stopPropagation();
    openAlbumModal(card.dataset.album);
  }, true);

  document.addEventListener('click', async (e) => {
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    switch (action) {
      case 'like-track': { e.preventDefault(); e.stopPropagation(); toggleLike(actionEl.dataset.album, Number(actionEl.dataset.trackIndex), actionEl); break; }
      case 'share-track': { e.preventDefault(); e.stopPropagation(); shareTrack(actionEl.dataset.album, Number(actionEl.dataset.trackIndex)); break; }
      case 'track-more': { e.preventDefault(); e.stopPropagation(); openTrackMoreMenu(actionEl.dataset.album, Number(actionEl.dataset.trackIndex), actionEl); break; }
      case 'play-track-in-player': {
        if (e.target.closest('button')) break;
        const albId = actionEl.dataset.album;
        const trackIdOrIndex = actionEl.dataset.trackId || actionEl.dataset.trackIndex;
        if (!albId || !trackIdOrIndex) break;
        playFromDiscography(albId, trackIdOrIndex, { forceRebuild: true });
        break;
      }
      case 'open-player': { if (e.target.closest('button')) break; openExpandedPlayer(actionEl.dataset.album, actionEl.dataset.trackId || Number(actionEl.dataset.trackIndex)); break; }
      case 'open-rent': { e.preventDefault(); e.stopPropagation(); openRentModal(actionEl.dataset.album, Number(actionEl.dataset.trackIndex)); break; }
      case 'open-plans': { e.preventDefault(); e.stopPropagation(); closeModal('rentModal'); openModal('plansModal'); break; }
      case 'play-queue': {
        const idx = Number(actionEl.dataset.queueIndex);
        if (!Number.isInteger(idx) || !playerQueue[idx]) break;
        playerQueueIndex = idx;
        const item = playerQueue[idx];
        playFromDiscography(item.albumId, item.trackIndex, { fromQueue: true });
        renderQueue();
        break;
      }
      case 'open-playlist': { openPlaylistPlayer(Number(actionEl.dataset.playlistIndex)); break; }
    }
  });

  const shopSearch = document.getElementById('shopSearch');
  if (shopSearch && shopSearch.dataset.bound !== '1') {
    shopSearch.dataset.bound = '1';
    shopSearch.addEventListener('input', debounce(() => { SITE.shopSearch = shopSearch.value; renderDiscography(); }, 250));
  }

  const filterBar = document.getElementById('filterBar');
  if (filterBar && filterBar.dataset.bound !== '1') {
    filterBar.dataset.bound = '1';
    filterBar.addEventListener('click', (e) => {
      const viewBtn = e.target.closest('.view-mode-btn');
      if (viewBtn) {
        filterBar.querySelectorAll('.view-mode-btn').forEach((b) => b.classList.remove('active'));
        viewBtn.classList.add('active');
        SITE.viewMode = viewBtn.dataset.viewMode === 'list' ? 'list' : 'cards';
        renderDiscography();
        return;
      }
      const filterBtn = e.target.closest('.filter-btn');
      if (!filterBtn) return;
      filterBar.querySelectorAll('.filter-btn').forEach((b) => { b.classList.remove('active'); b.setAttribute('aria-selected', 'false'); });
      filterBtn.classList.add('active'); filterBtn.setAttribute('aria-selected', 'true');
      SITE.filter = filterBtn.dataset.filter || 'all';
      renderDiscography();
    });
  }

  document.getElementById('navRadioLink')?.addEventListener('click', (e) => { e.preventDefault(); openRadioModalUI(); });
  document.getElementById('loginBtn')?.addEventListener('click', () => openModal('loginModal'));
  document.getElementById('signupBtn')?.addEventListener('click', () => openModal('signupModal'));
  document.getElementById('userChip')?.addEventListener('click', openAccountModal);
  document.getElementById('switchToSignup')?.addEventListener('click', () => { closeModal('loginModal'); openModal('signupModal'); });
  document.getElementById('switchToLogin')?.addEventListener('click', () => { closeModal('signupModal'); openModal('loginModal'); });
  document.getElementById('logoutBtn')?.addEventListener('click', async () => {
    try { await fetch('/api/auth?action=logout', { method: 'POST', credentials: 'same-origin' }); } catch {}
    SITE.user = null; SITE.rentals = [];
    closeModal('accountModal'); resetRadio(); updateAuthUI(); renderDiscography(); renderSpotifySections(); renderArtistHero(); initCarousels();
    toast('Você saiu da conta.', 'ℹ');
  });
  document.getElementById('loginForm')?.addEventListener('submit', onLoginSubmit);
  document.getElementById('signupForm')?.addEventListener('submit', onSignupSubmit);
  document.getElementById('newsletterForm')?.addEventListener('submit', (e) => { e.preventDefault(); toast('Obrigado! Em breve novidades.', '✦'); e.target.reset(); });
  document.getElementById('rentConfirmBtn')?.addEventListener('click', (e) => confirmRent(e));

  document.querySelectorAll('[data-close]').forEach((el) => {
    if (el.dataset.bound === '1') return;
    el.dataset.bound = '1';
    el.addEventListener('click', () => { el.closest('.modal-overlay')?.classList.remove('open'); document.body.style.overflow = ''; });
  });

  document.querySelectorAll('.modal-overlay').forEach((o) => {
    if (o.dataset.bound === '1') return;
    o.dataset.bound = '1';
    o.addEventListener('click', (e) => { if (e.target === o) { o.classList.remove('open'); document.body.style.overflow = ''; } });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    document.querySelectorAll('.modal-overlay.open').forEach((m) => m.classList.remove('open'));
    document.body.style.overflow = '';
  });

  document.addEventListener('keydown', (e) => {
    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
    const pub = document.getElementById('publicSite');
    const publicVisible = pub && pub.style.display !== 'none';
    if (e.code === 'Space' && !inField && publicVisible) { e.preventDefault(); togglePlay(); }
  });
}

async function onLoginSubmit(e) {
  e.preventDefault();
  const errEl = document.getElementById('loginError');
  const email = document.getElementById('loginEmail').value.trim().toLowerCase();
  const password = document.getElementById('loginPassword').value;
  if (!email || !password) { errEl.textContent = 'Preencha e-mail e senha.'; return; }
  errEl.textContent = 'Validando...';
  try {
    const r = await fetch('/api/auth?action=login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const json = await r.json();
    if (!r.ok || !json.ok) { errEl.textContent = json.error || 'E-mail ou senha incorretos.'; return; }
    errEl.textContent = '';
    // O backend devolve o plano no topo da resposta — mesmo formato do
    // loadUser(), para o chip não piscar "Free" até o /me responder.
    SITE.user = { ...json.user, plan: json.plan ?? json.user?.plan, planDegraded: json.planDegraded ?? false };
    e.target.reset(); closeModal('loginModal');
    await loadUser(); updateAuthUI(); renderDiscography(); renderSpotifySections(); renderArtistHero(); initCarousels();
    toast(`Bem-vindo, ${(json.user.name || json.user.email).split(' ')[0]}!`, '✦');
    openPendingRent();
  } catch (err) { console.error('[login]', err); errEl.textContent = 'Serviço indisponível.'; }
}

async function onSignupSubmit(e) {
  e.preventDefault();
  const errEl = document.getElementById('signupError');
  const name = document.getElementById('signupName').value.trim();
  const email = document.getElementById('signupEmail').value.trim().toLowerCase();
  const password = document.getElementById('signupPassword').value;
  if (name.length < 2) { errEl.textContent = 'Informe seu nome.'; return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { errEl.textContent = 'E-mail inválido.'; return; }
  if (password.length < 8) { errEl.textContent = 'Senha deve ter pelo menos 8 caracteres.'; return; }
  errEl.textContent = 'Criando conta...';
  try {
    const r = await fetch('/api/auth?action=signup', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email, password }) });
    const json = await r.json();
    if (!r.ok || !json.ok) { errEl.textContent = json.error || 'Não foi possível criar a conta.'; return; }
    if (json.requiresEmailConfirmation) { errEl.textContent = 'Verifique seu e-mail para ativar a conta.'; return; }
    // Mesmo formato do loadUser(): conta nova nasce free, mas o campo fica preenchido.
    SITE.user = { ...json.user, plan: json.plan ?? json.user?.plan ?? 'free', planDegraded: json.planDegraded ?? false };
    e.target.reset(); closeModal('signupModal');
    await loadUser(); updateAuthUI(); renderDiscography(); renderSpotifySections(); renderArtistHero(); initCarousels();
    toast('Conta criada. Bem-vindo!', '✦');
    openPendingRent();
  } catch (err) { console.error('[signup]', err); errEl.textContent = 'Serviço indisponível.'; }
}

function sanitizeRichText(html) {
  const raw = String(html || '');
  if (typeof DOMParser === 'undefined') return esc(raw);
  const doc = new DOMParser().parseFromString(`<div>${raw}</div>`, 'text/html');
  const container = doc.body.firstChild;
  const walk = (node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) continue;
      if (child.nodeType !== Node.ELEMENT_NODE) { child.remove(); continue; }
      const tag = child.tagName;
      const isBr = tag === 'BR';
      const isGoldSpan = tag === 'SPAN' && child.getAttribute('class') === 'gold';
      if (!isBr && !isGoldSpan) { child.replaceWith(doc.createTextNode(child.textContent || '')); continue; }
      for (const attr of Array.from(child.attributes)) {
        if (isGoldSpan && attr.name === 'class' && attr.value === 'gold') continue;
        child.removeAttribute(attr.name);
      }
      walk(child);
    }
  };
  walk(container);
  return container.innerHTML;
}

function normalizeNetwork(network) {
  let k = String(network ?? '').toLowerCase().trim().replace(/^fa[bsr]?-/, '').replace(/^icon-/, '').replace(/\s+/g, '');
  const aliases = { 'twitter': 'x', 'x-twitter': 'x', 'itunes': 'apple', 'apple-music': 'apple', 'music-apple': 'apple', 'amazon-music': 'amazon', 'fb': 'facebook', 'insta': 'instagram', 'ig': 'instagram', 'yt': 'youtube', 'whats': 'whatsapp', 'whatsapp-business': 'whatsapp', 'tg': 'telegram' };
  if (aliases[k]) k = aliases[k];
  return k;
}

function getSocialIconHTML(network) {
  const k = normalizeNetwork(network);
  const icons = {
    spotify: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/></svg>`,
    youtube: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>`,
    amazon: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M.045 18.02c.072-.116.187-.124.348-.022 3.636 2.11 7.594 3.166 11.87 3.166 2.852 0 5.668-.533 8.447-1.595l.315-.101c.178-.051.377.021.377.234 0 .115-.104.199-.208.256-2.68 1.586-5.688 2.38-9.024 2.38-3.801 0-7.173-1.16-10.115-3.482-.148-.115-.16-.26-.01-.836zM6.582 9.53c0-1.141.286-2.093.86-2.854.574-.762 1.32-1.142 2.239-1.142.732 0 1.36.229 1.882.687.522.458.877 1.086 1.066 1.884h.045c.234-.798.6-1.426 1.098-1.884.499-.458 1.127-.687 1.884-.687.92 0 1.667.38 2.24 1.142.574.761.86 1.713.86 2.854 0 1.172-.297 2.14-.892 2.904-.595.765-1.36 1.147-2.295 1.147-.757 0-1.388-.232-1.894-.696-.505-.464-.86-1.114-1.065-1.951h-.046c-.219.843-.574 1.494-1.065 1.951-.49.464-1.122.696-1.893.696-.936 0-1.7-.382-2.295-1.147-.596-.765-.893-1.732-.893-2.904z"/></svg>`,
    facebook: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>`,
    tiktok: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/></svg>`,
    apple: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z"/></svg>`,
    instagram: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324zM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881z"/></svg>`,
    x: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>`,
    whatsapp: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347"/></svg>`,
    link: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z"/></svg>`
  };
  return icons[k] || icons.link;
}

function applyBackgroundImage(url) {
  const safe = safeMediaUrl(url);
  if (!safe) { document.body.style.backgroundImage = ''; return; }
  document.body.style.backgroundImage = `linear-gradient(rgba(11,10,12,0.85), rgba(11,10,12,0.85)), url('${safe}')`;
  document.body.style.backgroundSize = 'cover';
  document.body.style.backgroundAttachment = 'fixed';
}

function applyImageSafe(el, url, cls, onFail) {
  if (!el) return;
  const safe = safeMediaUrl(url);
  if (!safe) { el.classList.remove(cls); el.style.backgroundImage = ''; if (onFail) onFail(); return; }
  el.classList.add(cls);
  el.style.backgroundImage = `url('${safe}')`;
}

function updateAuthUI() {
  const u = SITE.user;
  const chip = document.getElementById('userChip');
  const loginBtn = document.getElementById('loginBtn');
  const signupBtn = document.getElementById('signupBtn');
  if (u) {
    if (loginBtn) loginBtn.style.display = 'none';
    if (signupBtn) signupBtn.style.display = 'none';
    if (chip) chip.classList.add('visible');
    const avatar = document.getElementById('userAvatar');
    if (avatar) avatar.textContent = (u.name || u.email || '?').charAt(0).toUpperCase();
    const nameMini = document.getElementById('userNameMini');
    if (nameMini) nameMini.textContent = (u.name || u.email || '').split(' ')[0];
    const planMini = document.getElementById('userPlanMini');
    if (planMini) planMini.textContent = u.plan === 'anual' ? 'Premium Anual' : u.plan === 'premium' ? 'Premium' : 'Free';
  } else {
    if (loginBtn) loginBtn.style.display = '';
    if (signupBtn) signupBtn.style.display = '';
    if (chip) chip.classList.remove('visible');
  }
}

function openAccountModal() {
  const u = SITE.user;
  if (!u) { openModal('loginModal'); return; }
  const avatar = document.getElementById('accountAvatar');
  if (avatar) avatar.textContent = (u.name || u.email || '?').charAt(0).toUpperCase();
  const name = document.getElementById('accountName');
  if (name) name.textContent = u.name || 'Usuário';
  const email = document.getElementById('accountEmail');
  if (email) email.textContent = u.email || '';
  const planValue = document.getElementById('accountPlanValue');
  if (planValue) planValue.textContent = u.plan === 'anual' ? 'Premium Anual' : u.plan === 'premium' ? 'Premium' : 'Free';
  const planDesc = document.getElementById('accountPlanDesc');
  if (planDesc) planDesc.textContent = u.plan === 'free' ? 'Acesso a prévias + loja de faixas.' : 'Acesso completo + downloads.';
  const actions = document.getElementById('accountActions');
  if (actions) {
    const isFree = u.plan === 'free';
    if (isFree) {
      actions.innerHTML = `<button class="btn btn-primary btn-block" id="accountUpgradeBtn">Fazer upgrade para Premium</button>`;
      document.getElementById('accountUpgradeBtn')?.addEventListener('click', () => { closeModal('accountModal'); openModal('plansModal'); });
    } else {
      actions.innerHTML = `<button class="btn btn-primary btn-block" id="accountManageBtn">Gerenciar assinatura</button>`;
      document.getElementById('accountManageBtn')?.addEventListener('click', () => { closeModal('accountModal'); openManageModal(); });
    }
  }
  openModal('accountModal');
}

function initPlayer() {
  audio = document.getElementById('audio');
  if (!audio) { console.error('[player] elemento <audio id="audio"> não encontrado'); return; }
  audio.volume = lastVolume;
  audio.addEventListener('timeupdate', onTimeUpdate);
  audio.addEventListener('play', onPlay);
  audio.addEventListener('pause', onPause);
  audio.addEventListener('seeked', syncSiteMediaPosition); // NB-02: barra da notificação acompanha o seek
  audio.addEventListener('error', onError);
  audio.addEventListener('ended', onEnded);
  audio.addEventListener('loadedmetadata', syncProgress);
  audio.addEventListener('loadedmetadata', syncExpandedProgress);
  bindPlayerControls();
  bindFullscreenBtn();
  setupSiteMediaSessionHandlers(); // NB-02: botões da notificação de mídia
  updateMuteButtons();
  console.log('[player] init OK');
}

// ─── NB-02 (05/12/2026): MEDIA SESSION NO SITE (index) ───────
// O player dedicado (/player.html) já integra a notificação de mídia
// (MS-01). O player do index (modal expandido) tocava sem MediaSession:
// a notificação ficava sem título/artista/capa e sem botões. Aqui
// completamos com o mesmo conjunto de ações.
function siteMediaSessionAvailable() {
  return 'mediaSession' in navigator && typeof MediaMetadata !== 'undefined';
}

function updateSiteMediaSession(track, album) {
  if (!siteMediaSessionAvailable()) return;
  try {
    const coverImg = track?.coverUrl || album?.coverImage || album?.coverUrl;
    const cover = safeMediaUrl(coverImg) || '/assets/img/tema.webp';
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track?.title || 'Sem título',
      artist: 'Joseph Matthos',
      album: album?.title || 'Álbum',
      artwork: [96, 128, 192, 256, 384, 512].map((s) => ({ src: cover, sizes: `${s}x${s}` }))
    });
  } catch (e) { console.warn('[MediaSession]', e); }
}

function syncSiteMediaPosition() {
  if (!siteMediaSessionAvailable() || !navigator.mediaSession.setPositionState) return;
  if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate || 1,
      position: Math.max(0, Math.min(audio.currentTime || 0, audio.duration))
    });
  } catch (e) { /* estado mudou entre frames — ignora */ }
}

function syncSiteMediaSessionState() {
  if (!siteMediaSessionAvailable()) return;
  try { navigator.mediaSession.playbackState = audio && !audio.paused ? 'playing' : 'paused'; } catch {}
  syncSiteMediaPosition();
}

function setupSiteMediaSessionHandlers() {
  if (!siteMediaSessionAvailable()) return;
  [['play', () => togglePlay()],
   ['pause', () => { if (audio && !audio.paused) audio.pause(); }],
   ['nexttrack', () => nextTrack()],
   ['previoustrack', () => prevTrack()],
   ['seekbackward', (d) => { if (audio) { audio.currentTime = Math.max(0, audio.currentTime - (Number(d.seekOffset) || 10)); syncSiteMediaPosition(); } }],
   ['seekforward', (d) => { if (audio && Number.isFinite(audio.duration)) { audio.currentTime = Math.min(audio.duration, audio.currentTime + (Number(d.seekOffset) || 10)); syncSiteMediaPosition(); } }],
   ['seekto', (d) => { if (audio && Number.isFinite(audio.duration) && Number.isFinite(d.seekTime)) { audio.currentTime = Math.max(0, Math.min(audio.duration, Number(d.seekTime))); syncSiteMediaPosition(); } }],
   ['stop', () => { if (audio) audio.pause(); }]
  ].forEach(([a, h]) => { try { navigator.mediaSession.setActionHandler(a, h); } catch {} });
}

// BG-01 (16/12/2026 — "continuar tocando com a tela apagada"): o áudio do
// site segue tocando com a tela em descanso (elemento <audio> + MediaSession
// NB-02 já ativo; a notificação mostra título, artista, capa e barra
// arrastável). Refino: quando o sistema dorme a aba e ela volta, o Chrome
// pode ter descartado a notificação. Ao ficar visível de novo, reafirma
// metadata + estado + posição — sem pausar nem recomeçar nada.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (!siteMediaSessionAvailable()) return;
  if (currentTrackIdentity) {
    try {
      const bgAlbum = findAlbum(currentTrackIdentity.albumId);
      const bgTrack = bgAlbum && Array.isArray(bgAlbum.tracks)
        ? bgAlbum.tracks[currentTrackIdentity.trackIndex] : null;
      if (bgTrack) updateSiteMediaSession(bgTrack, bgAlbum);
    } catch (e) { /* noop */ }
  }
  try { syncSiteMediaSessionState(); } catch (e) { /* noop */ }
});

// ─── Rádio: modal funcional (auditoria 28/11/2026) ────────────
// O navRadioLink chamava openRadioModal() direto: o #radioModal
// (header + #radioContent) nunca era exibido nem preenchido. Agora
// o link abre o modal com os botões; openRadioModal() da rádio
// continua sendo quem verifica premium e inicia a fila embaralhada.
function openRadioModalUI() {
  const content = document.getElementById('radioContent');
  if (!content) { openRadioModal(); return; }

  const active = isRadioActive();
  content.innerHTML = `
    <div class="radio-actions">
      <button type="button" class="radio-play" id="radioPlayBtn">
        <span aria-hidden="true">▶</span> ${active ? 'Reiniciar rádio' : 'Tocar rádio'}
      </button>
      ${active ? '<button type="button" class="radio-stop" id="radioStopBtn"><span aria-hidden="true">⏹</span> Encerrar rádio</button>' : ''}
    </div>
    <p class="radio-note">${active
      ? 'A rádio está tocando — a fila embaralhada continua até você encerrar.'
      : 'Toda a discografia em ordem aleatória; ao terminar, recomeça do início — sem parar.'}</p>`;

  document.getElementById('radioPlayBtn')?.addEventListener('click', () => {
    // M-5 (auditoria 03/12/2026): startPlayback:false — o play inline no
    // player oculto do index era abortado pela navegação (e o player
    // re-embaralha a fila sozinho em /player.html?radio=true). Aqui só
    // validamos premium e persistimos a fila; quem toca é o player.
    const ok = openRadioModal({ startPlayback: false });
    if (!ok) { closeModal('radioModal'); return; }
    // O index não tem player visível — a barra fixa foi aposentada
    // (style.css: .player { display:none !important }) e toda reprodução
    // do site abre player.html. O radio.js já persistiu a fila embaralhada
    // no sessionStorage; ?radio=true retoma a fila com a UI completa.
    window.location.assign('/player.html?radio=true');
  });
  document.getElementById('radioStopBtn')?.addEventListener('click', () => {
    resetRadio();
    closeModal('radioModal');
    toast('Rádio encerrada. A faixa atual termina normalmente.', '⏹');
  });

  openModal('radioModal');
}

function checkAlbumHash() {
  if (location.hash === '#planos') { openModal('plansModal'); return; }
  const m = location.hash.match(/^#album-(.+)$/);
  if (!m) return;
  const id = decodeURIComponent(m[1]);
  const modal = document.getElementById('albumModal');
  if (modal && modal.classList.contains('open')) {
    const titleEl = modal.querySelector('#albumModalTitle');
    const currentAlbum = findAlbum(id);
    if (currentAlbum && titleEl && titleEl.textContent === currentAlbum.title) return;
  }
  openAlbumModal(id);
}

window.addEventListener('hashchange', checkAlbumHash);

// ─── DEEP-LINK DE ALUGUEL (?rent=<trackId>) ───────────────────
// O player (player.js) envia o usuário para '/?rent=<id>' quando
// ele precisa entrar na conta antes de alugar. Sem este tratamento,
// o botão "Alugar" apenas levava ao index sem fazer nada.
let _pendingRentTrackId = null;

function checkRentParam() {
  let rentTrackId = null;
  try {
    const params = new URLSearchParams(location.search);
    rentTrackId = params.get('rent');
    if (rentTrackId) {
      // Limpa a query para não reabrir o modal ao recarregar a página.
      history.replaceState(null, '', location.pathname + (location.hash || ''));
    }
  } catch {}
  if (!rentTrackId) return;
  rentTrackId = String(rentTrackId).trim();
  if (!rentTrackId || rentTrackId.length > 128) return;
  if (!SITE.user) {
    _pendingRentTrackId = rentTrackId;
    toast('Entre na sua conta para alugar.', 'ℹ');
    openModal('loginModal');
    return;
  }
  openRentModalByTrackId(rentTrackId);
}

function openRentModalByTrackId(trackId) {
  let albumId = null;
  for (const album of SITE.albums || []) {
    if (!album || !album.id) continue;
    const tracks = resolveAlbumTracks(album);
    if (tracks.some((t) => t && t.id != null && String(t.id) === String(trackId))) { albumId = album.id; break; }
  }
  if (!albumId) { toast('Faixa indisponível para aluguel.', '⚠'); return; }
  // openRentModal → findTrackByIndex aceita tanto o id da faixa quanto o índice.
  openRentModal(albumId, trackId);
}

function openPendingRent() {
  if (!_pendingRentTrackId) return;
  const id = _pendingRentTrackId;
  _pendingRentTrackId = null;
  openRentModalByTrackId(id);
}

function toggleLike(albumId, trackIndex, btn) {
  if (!albumId || !Number.isFinite(trackIndex)) return;
  const key = `jm_like_${albumId}_${trackIndex}`;
  const liked = localStorage.getItem(key) === '1';
  const newState = !liked;
  if (newState) localStorage.setItem(key, '1'); else localStorage.removeItem(key);
  if (btn) {
    btn.classList.toggle('liked', newState);
    btn.setAttribute('aria-pressed', newState ? 'true' : 'false');
    btn.setAttribute('title', newState ? 'Remover dos curtidos' : 'Curtir');
  }
}

async function shareTrack(albumId, trackIndexOrId) {
  const album = findAlbum(albumId);
  const track = findTrackByIndex(albumId, trackIndexOrId);
  const title = track && track.title ? `${track.title} — Joseph Matthos` : 'Joseph Matthos';
  const url = `${location.origin}${location.pathname}#album-${albumId}`;
  if (navigator.share) { try { await navigator.share({ title, url }); } catch (e) {} return; }
  try { await navigator.clipboard.writeText(url); if (typeof toast === 'function') toast('Link copiado!'); else alert('Link copiado!'); }
  catch (e) { alert('Não foi possível copiar o link.'); }
}

function bindPlayerControls() {
  const bind = (id, fn) => { const el = document.getElementById(id); if (!el) return; if (el.dataset.bound === '1') return; el.dataset.bound = '1'; el.addEventListener('click', fn); };
  bind('playBtn', togglePlay);
  bind('nextBtn', nextTrack);
  bind('prevBtn', prevTrack);
  bind('muteBtn', toggleMute);
  bind('lyricsBtn', () => document.getElementById('lyricsDrawer')?.classList.toggle('open'));
  bind('closeExpandedPlayer', closeExpandedPlayer);
  bind('expandedPlayBtn', togglePlay);
  bind('expandedNextBtn', nextTrack);
  bind('expandedPrevBtn', prevTrack);
  bind('expandedMuteBtn', toggleMute);
  bind('expandedShuffleBtn', toggleShuffle);

  bind('expandedLikeBtn', () => {
    const info = getTrackKeyFromCurrent();
    if (!info) return;
    const isLiked = localStorage.getItem(info.key) === '1';
    if (isLiked) localStorage.removeItem(info.key); else localStorage.setItem(info.key, '1');
    updateExpandedLikeButton(null);
    document.querySelectorAll(`[data-action="like-track"][data-album="${info.albumId}"][data-track-index="${info.trackIndex}"]`).forEach((el) => {
      const liked = localStorage.getItem(info.key) === '1';
      el.classList.toggle('liked', liked);
      el.setAttribute('aria-pressed', liked ? 'true' : 'false');
    });
    const bottomLike = document.getElementById('bottomLikeBtn');
    if (bottomLike) bottomLike.classList.toggle('liked', localStorage.getItem(info.key) === '1');
  });

  bind('expandedFullscreenBtn', async () => {
    const player = document.querySelector('#expandedPlayerModal .music-player');
    if (!player) return;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    try {
      if (fsEl) { if (document.exitFullscreen) await document.exitFullscreen(); else if (document.webkitExitFullscreen) await document.webkitExitFullscreen(); }
      else { if (player.requestFullscreen) await player.requestFullscreen(); else if (player.webkitRequestFullscreen) await player.webkitRequestFullscreen(); }
    } catch (e) { console.warn('[fullscreen]', e); }
  });

  bindProgressBar('progressBar');
  bindProgressBar('expandedProgressBar');
  bindVolumeBar('volumeBar');
  bindMobileTabs();

  bind('bottomLikeBtn', () => {
    const info = getTrackKeyFromCurrent();
    if (!info) return;
    const isLiked = localStorage.getItem(info.key) === '1';
    if (isLiked) localStorage.removeItem(info.key); else localStorage.setItem(info.key, '1');
    updateExpandedLikeButton(null);
    const btn = document.getElementById('bottomLikeBtn');
    if (btn) btn.classList.toggle('liked', !isLiked);
    document.querySelectorAll(`[data-action="like-track"][data-album="${info.albumId}"][data-track-index="${info.trackIndex}"]`).forEach((el) => {
      const liked = localStorage.getItem(info.key) === '1';
      el.classList.toggle('liked', liked);
      el.setAttribute('aria-pressed', liked ? 'true' : 'false');
    });
    toast(isLiked ? 'Removido dos curtidos' : 'Curtido!', '❤️');
  });

  bind('bottomLyricsBtn', () => {
    const modal = document.getElementById('expandedPlayerModal');
    const player = modal?.querySelector('.music-player');
    const tabs = modal?.querySelectorAll('.mobile-tab');
    if (!modal || !player || !tabs) return;
    tabs.forEach((t) => { const isLyrics = t.dataset.tab === 'lyrics'; t.classList.toggle('active', isLyrics); t.setAttribute('aria-selected', isLyrics ? 'true' : 'false'); });
    player.classList.add('mobile-lyrics');
    renderLyricsPanel();
  });

  bind('bottomShareBtn', () => {
    if (currentTrackIdentity) shareTrack(currentTrackIdentity.albumId, currentTrackIdentity.trackIndex);
    else toast('Nenhuma faixa tocando.', 'ℹ');
  });

  bind('bottomQueueBtn', () => {
    const modal = document.getElementById('expandedPlayerModal');
    const player = modal?.querySelector('.music-player');
    const tabs = modal?.querySelectorAll('.mobile-tab');
    if (!modal || !player || !tabs) return;
    tabs.forEach((t) => { const isMusic = t.dataset.tab === 'music'; t.classList.toggle('active', isMusic); t.setAttribute('aria-selected', isMusic ? 'true' : 'false'); });
    player.classList.remove('mobile-lyrics');
    renderTracklistPanel();
  });
}

function bindMobileTabs() {
  const modal = document.getElementById('expandedPlayerModal');
  const player = modal?.querySelector('.music-player');
  const tabs = modal?.querySelectorAll('.mobile-tab');
  if (!modal || !player || !tabs || !tabs.length) return;
  tabs.forEach((tab) => {
    if (tab.dataset.bound === '1') return;
    tab.dataset.bound = '1';
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      const isLyrics = target === 'lyrics';
      tabs.forEach((t) => { const active = t.dataset.tab === target; t.classList.toggle('active', active); t.setAttribute('aria-selected', active ? 'true' : 'false'); });
      player.classList.toggle('mobile-lyrics', isLyrics);
      if (isLyrics) renderLyricsPanel(); else renderTracklistPanel();
    });
  });
}

function bindFullscreenBtn() {
  const btn = document.getElementById('expandedFullscreenBtn');
  const player = document.querySelector('#expandedPlayerModal .music-player');
  if (!btn || !player || btn.dataset.bound === '1') return;
  btn.dataset.bound = '1';
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const supportsFullscreen = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  if (isIOS || !supportsFullscreen) { btn.style.display = 'none'; return; }
  const getFsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  const requestFs = (el) => { if (el.requestFullscreen) return el.requestFullscreen(); if (el.webkitRequestFullscreen) return el.webkitRequestFullscreen(); };
  const exitFs = () => { if (document.exitFullscreen) return document.exitFullscreen(); if (document.webkitExitFullscreen) return document.webkitExitFullscreen(); };
  btn.addEventListener('click', async () => {
    try { if (getFsElement()) await exitFs(); else await requestFs(player); }
    catch (err) { console.warn('[fullscreen]', err?.message); }
  });
}

function getAudioErrorMessage(audioElement) {
  const error = audioElement?.error;
  if (!error) return 'Erro desconhecido ao carregar o áudio.';
  switch (error.code) {
    case MediaError.MEDIA_ERR_ABORTED: return 'O carregamento do áudio foi interrompido.';
    case MediaError.MEDIA_ERR_NETWORK: return 'Erro de rede ao acessar o áudio.';
    case MediaError.MEDIA_ERR_DECODE: return 'O navegador não conseguiu decodificar o áudio.';
    case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED: return 'Formato de áudio não suportado ou arquivo indisponível.';
    default: return 'Erro ao carregar o áudio.';
  }
}

function waitForAudioReady(audioElement, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    if (!audioElement) { reject(new Error('Elemento de áudio não encontrado.')); return; }
    if (audioElement.readyState >= 3) { resolve(); return; }
    let finished = false;
    const cleanup = () => { audioElement.removeEventListener('canplay', onReady); audioElement.removeEventListener('canplaythrough', onReady); audioElement.removeEventListener('error', onError); clearTimeout(timeoutId); };
    const onReady = () => { if (finished) return; finished = true; cleanup(); resolve(); };
    const onError = () => { if (finished) return; finished = true; cleanup(); reject(new Error(getAudioErrorMessage(audioElement))); };
    const timeoutId = setTimeout(() => { if (finished) return; finished = true; cleanup(); reject(new Error('Tempo limite ao carregar o áudio.')); }, timeoutMs);
    audioElement.addEventListener('canplay', onReady);
    audioElement.addEventListener('canplaythrough', onReady);
    audioElement.addEventListener('error', onError);
  });
}

function clearRenewTimer() { if (renewTimer) { clearTimeout(renewTimer); renewTimer = null; } }

function scheduleRenewal() {
  clearRenewTimer();
  if (!currentStream || currentStream.source !== 'full') return;
  if (!currentStream.expiresIn || currentStream.expiresIn <= 0) return;
  const renewAfterMs = Math.floor(currentStream.expiresIn * 1000 * 0.8);
  renewTimer = setTimeout(() => { renewSignedUrl().catch((err) => console.warn('[player] renovação falhou:', err?.message)); }, renewAfterMs);
}

async function renewSignedUrl() {
  if (isRenewing) return;
  if (!currentStream || currentStream.source !== 'full') return;
  isRenewing = true;
  const { trackId } = currentStream;
  const wasPlaying = audio && !audio.paused;
  const savedTime = audio?.currentTime || 0;
  const savedVolume = audio?.volume ?? lastVolume;
  try {
    // F-04: /api/stream responde 302 → bytes de áudio; renova reatribuindo o src
    // (o elemento de mídia segue o redirect nativamente e envia os cookies)
    audio.src = `/api/stream?trackId=${encodeURIComponent(trackId)}`;
    audio.volume = savedVolume;
    audio.load();
    audio.addEventListener('loadedmetadata', () => {
      try { if (Number.isFinite(audio.duration) && savedTime < audio.duration) audio.currentTime = savedTime; }
      catch (err) { console.debug('[player] falha ao restaurar posição:', err); }
      if (wasPlaying) audio.play().catch(() => {});
    }, { once: true });
    scheduleRenewal();
    console.log('[player] URL renovada');
  } catch (err) { console.warn('[player] renovação falhou:', err?.message); }
  finally { isRenewing = false; }
}

function buildQueueForAlbum(albumId, startIndex) {
  const album = findAlbum(albumId);
  if (!album) { playerQueue = []; playerQueueIndex = -1; return; }
  const albumTracks = resolveAlbumTracks(album);
  let indices = albumTracks.map((t) => t.id).filter(Boolean);
  if (shuffleEnabled && indices.length > 1) {
    indices = shuffleArray(indices);
    const clickedPos = indices.indexOf(startIndex);
    if (clickedPos > 0) [indices[0], indices[clickedPos]] = [indices[clickedPos], indices[0]];
  }
  playerQueue = indices.map((trackId) => ({ albumId, trackId }));
  playerQueueIndex = playerQueue.findIndex((q) => q.albumId === albumId && String(q.trackId) === String(startIndex));
  if (playerQueueIndex < 0) playerQueueIndex = 0;
  const shuffleBtn = document.getElementById('expandedShuffleBtn');
  if (shuffleBtn) { shuffleBtn.hidden = albumTracks.length <= 1; shuffleBtn.classList.toggle('active', shuffleEnabled && albumTracks.length > 1); }
}

function shuffleArray(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function toggleShuffle() {
  shuffleEnabled = !shuffleEnabled;
  const shuffleBtn = document.getElementById('expandedShuffleBtn');
  if (shuffleBtn) shuffleBtn.classList.toggle('active', shuffleEnabled);
  if (currentTrackIdentity) { buildQueueForAlbum(currentTrackIdentity.albumId, currentTrackIdentity.trackId); renderQueue(); }
  toast(shuffleEnabled ? 'Aleatório ativado.' : 'Aleatório desativado.', '🔀');
}

function renderQueue() {
  const wrap = document.getElementById('expandedPlayerQueue');
  if (wrap) { wrap.hidden = true; wrap.innerHTML = ''; }
  return;
}

async function playFromDiscography(albumId, trackIndexOrId, opts = {}) {
  const album = findAlbum(albumId);
  if (!album) return;
  const track = findTrackByIndex(albumId, trackIndexOrId);
  if (!track) { console.warn('[player] faixa não encontrada:', albumId, trackIndexOrId); return; }
  const trackId = track.id;
  if (!trackId) { console.error('[player] faixa sem id:', track); toast('Faixa sem ID — não foi possível carregar.', '⚠'); return; }
  const realIndex = Number(track.trackNumber ?? track.trackIndex) || 0;
  if (!opts.fromQueue) buildQueueForAlbum(albumId, trackId);
  if (currentAbortController) currentAbortController.abort();
  currentAbortController = new AbortController();
  clearRenewTimer();
  isRenewing = false;
  currentTrackIdentity = { albumId, trackIndex: realIndex, trackId, trackTitle: track.title, identity: `${albumId}:${realIndex}` };
  syncRadioOnTrackChange(albumId, realIndex);
  const titleEl = document.getElementById('nowTitle');
  if (titleEl) titleEl.textContent = track.title;
  const artistEl = document.getElementById('nowArtist');
  if (artistEl) artistEl.textContent = `Joseph Matthos · ${album.title}`;
  syncExpandedPlayer(track, album, false);
  updateSiteMediaSession(track, album); // NB-02: metadados na notificação de mídia
  updatePlayingHighlight();
  const src = `/api/stream?trackId=${encodeURIComponent(trackId)}`;
  const source = 'auto';
  const isUserPremium = isPremium();
  const isUserRented = isRented(albumId, realIndex);
  const unlocked = isUserPremium || isUserRented;
  if (unlocked) previewState = { active: false, start: 0, end: Infinity };
  else { const duration = Math.max(1, Number(30) || 30); previewState = { active: true, start: 0, end: duration }; }
  previewNoticeTrackKey = '';
  currentStream = { albumId, trackIndex: realIndex, trackId, unlocked, source: unlocked ? 'full' : 'preview', url: src, expiresIn: 300, loadedAt: Date.now() };
  audio.pause(); audio.removeAttribute('src'); audio.preload = 'auto'; audio.load(); audio.src = src;
  const artistEl2 = document.getElementById('nowArtist');
  if (artistEl2) artistEl2.textContent = `Joseph Matthos · ${album.title}` + (unlocked ? '' : ' (prévia)');
  const cover = document.getElementById('playerCover');
  if (cover) {
    const coverImg = album.coverImage || album.coverUrl;
    const safeCover = safeMediaUrl(coverImg);
    if (safeCover) { cover.classList.add('has-cover'); cover.style.backgroundImage = `url('${safeCover}')`; }
    else { cover.classList.remove('has-cover'); cover.style.backgroundImage = ''; }
  }
  document.getElementById('previewBadge')?.classList.toggle('visible', !unlocked);
  document.getElementById('expandedPreviewBadge')?.classList.toggle('visible', !unlocked);
  const playerEl = document.querySelector('#expandedPlayerModal .music-player');
  if (playerEl) {
    const coverImg = track.coverUrl || album.coverImage || album.coverUrl;
    const safeCover = safeMediaUrl(coverImg);
    if (safeCover) { playerEl.style.backgroundImage = `url('${safeCover}')`; playerEl.style.backgroundSize = 'cover'; playerEl.style.backgroundPosition = 'center'; playerEl.setAttribute('data-has-bg', '1'); }
  }
  syncExpandedPlayer(track, album, unlocked);
  renderExpandedPlayerActions(albumId, realIndex);
  renderQueue();
  updatePlayingHighlight();
  try { await waitForAudioReady(audio); await audio.play(); if (unlocked) scheduleRenewal(); }
  catch (err) {
    console.error('[player] falha na reprodução:', err);
    const code = audio?.error?.code;
    if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) toast('O formato deste áudio não é suportado pelo navegador.', '⚠');
    else if (code === MediaError.MEDIA_ERR_NETWORK) toast('Não foi possível acessar o arquivo de áudio.', '⚠');
    else if (code === MediaError.MEDIA_ERR_DECODE) toast('Erro ao decodificar o áudio. Tente novamente.', '⚠');
  }
}

function togglePlay() {
  if (!audio || !audio.src) return;
  if (audio.paused) { if (previewState.active && audio.currentTime >= previewState.end - 0.5) audio.currentTime = previewState.start; audio.play().catch(() => {}); }
  else audio.pause();
}

function nextTrack() {
  if (!playerQueue.length || playerQueueIndex < 0) return;
  if (playerQueueIndex + 1 >= playerQueue.length) { audio.pause(); return; }
  playerQueueIndex++;
  const item = playerQueue[playerQueueIndex];
  playFromDiscography(item.albumId, item.trackId, { fromQueue: true });
  // PERF: era setTimeout(100ms) — atraso artificial na troca de faixa.
  try { renderTracklistPanel(); } catch {}
}

function prevTrack() {
  if (!audio || !playerQueue.length || playerQueueIndex < 0) return;
  if (audio.currentTime > 3 && !previewState.active) { audio.currentTime = 0; return; }
  if (playerQueueIndex - 1 < 0) return;
  playerQueueIndex--;
  const item = playerQueue[playerQueueIndex];
  playFromDiscography(item.albumId, item.trackId, { fromQueue: true });
  // PERF: era setTimeout(100ms) — atraso artificial na troca de faixa.
  try { renderTracklistPanel(); } catch {}
}

function onEnded() { if (isRadioActive() && onRadioTrackEnded()) return; nextTrack(); }
function toggleMute() {
  if (!audio) return;
  if (muted) { audio.volume = lastVolume || 0.8; muted = false; } else { lastVolume = audio.volume; audio.volume = 0; muted = true; }
  updateMuteButtons(); updateVolumeFill();
}

function updateMuteButtons() {
  const icon = muted || audio?.volume === 0 ? '🔇' : audio?.volume < 0.5 ? '🔉' : '🔊';
  const btn = document.getElementById('muteBtn');
  if (btn) btn.textContent = icon;
  const expBtn = document.getElementById('expandedMuteBtn');
  if (expBtn) {
    const svg = expBtn.querySelector('svg');
    if (svg) {
      const isMuted = muted || audio?.volume === 0;
      svg.innerHTML = isMuted
        ? '<path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>'
        : '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>';
    }
  }
}

function updateVolumeFill() {
  const fill = document.getElementById('volumeFill');
  if (fill && audio) fill.style.width = audio.volume * 100 + '%';
  const bar = document.getElementById('volumeBar');
  if (bar && audio) bar.setAttribute('aria-valuenow', Math.round(audio.volume * 100));
}

function bindProgressBar(id) {
  const bar = document.getElementById(id);
  if (!bar) return; if (bar.dataset.bound === '1') return; bar.dataset.bound = '1';
  const seek = (clientX) => {
    if (!audio || !audio.duration) return;
    const rect = bar.getBoundingClientRect();
    const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    if (previewState.active) audio.currentTime = previewState.start + pct * (previewState.end - previewState.start);
    else audio.currentTime = pct * audio.duration;
    syncProgress(); syncExpandedProgress();
  };
  bar.addEventListener('click', (e) => seek(e.clientX));
  bar.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(5); } else if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(-5); } });
}

function seekBy(seconds) {
  if (!audio || !audio.duration) return;
  let t = audio.currentTime + seconds;
  if (previewState.active) { t = Math.min(t, previewState.end - 0.1); t = Math.max(t, previewState.start); }
  else { t = Math.min(Math.max(t, 0), audio.duration); }
  audio.currentTime = t; syncProgress(); syncExpandedProgress();
}

function bindVolumeBar(id) {
  const bar = document.getElementById(id);
  if (!bar) return; if (bar.dataset.bound === '1') return; bar.dataset.bound = '1';
  bar.addEventListener('click', (e) => {
    if (!audio) return;
    const rect = bar.getBoundingClientRect();
    const v = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    audio.volume = v; lastVolume = v; muted = v === 0; updateVolumeFill(); updateMuteButtons();
  });
}

function onTimeUpdate() {
  if (!audio || isSeeking) return;
  if (previewState.active && audio.currentTime >= previewState.end) {
    audio.pause(); audio.currentTime = previewState.end;
    const key = currentTrackIdentity ? currentTrackIdentity.identity : '';
    if (previewNoticeTrackKey !== key) { toast('Prévia encerrada. Alugue ou assine para ouvir completa.', '🎧'); previewNoticeTrackKey = key; }
  }
  syncProgress(); syncExpandedProgress(); updateLyricsPosition();
}

function syncProgress() {
  const fill = document.getElementById('progressFill');
  const currentTimeEl = document.getElementById('currentTime');
  const durationEl = document.getElementById('duration');
  const bar = document.getElementById('progressBar');
  const total = previewState.active ? previewState.end - previewState.start : audio?.duration;
  const current = previewState.active ? Math.max(0, (audio?.currentTime || 0) - previewState.start) : audio?.currentTime || 0;
  const pct = Number.isFinite(total) && total > 0 ? Math.min(100, (current / total) * 100) : 0;
  if (fill) fill.style.width = pct + '%';
  if (currentTimeEl) currentTimeEl.textContent = formatTime(current);
  if (durationEl) durationEl.textContent = formatTime(total);
  if (bar) bar.setAttribute('aria-valuenow', Math.round(pct));
}

function syncExpandedProgress() {
  const fill = document.getElementById('expandedProgressFill');
  const currentTimeEl = document.getElementById('expandedCurrentTime');
  const durationEl = document.getElementById('expandedDuration');
  const bar = document.getElementById('expandedProgressBar');
  const total = previewState.active ? previewState.end - previewState.start : audio?.duration;
  const current = previewState.active ? Math.max(0, (audio?.currentTime || 0) - previewState.start) : audio?.currentTime || 0;
  const pct = Number.isFinite(total) && total > 0 ? Math.min(100, (current / total) * 100) : 0;
  if (fill) fill.style.width = pct + '%';
  if (currentTimeEl) currentTimeEl.textContent = formatTime(current);
  if (durationEl) durationEl.textContent = formatTime(total);
  if (bar) bar.setAttribute('aria-valuenow', Math.round(pct));
}

function updateLyricsPosition() {
  const containers = [document.getElementById('lyricsContent'), document.getElementById('expandedLyricsContent')];
  for (const container of containers) {
    if (!container) continue;
    const lines = container.querySelectorAll('.lyric-line');
    if (!lines.length) continue;
    let active = -1;
    const t = audio?.currentTime || 0;
    lines.forEach((line, index) => { if (Number(line.dataset.lyricTime) <= t) active = index; });
    lines.forEach((line, index) => line.classList.toggle('active', index === active));
    if (active >= 0 && lines[active].scrollIntoView) lines[active].scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function onPlay() {
  const btn = document.getElementById('playBtn'); if (btn) btn.textContent = '⏸';
  const cover = document.getElementById('playerCover'); if (cover) cover.classList.add('spinning');
  const expandedBtn = document.getElementById('expandedPlayBtn'); const expandedIcon = document.getElementById('expandedPlayIcon');
  if (expandedBtn) expandedBtn.classList.add('playing');
  if (expandedIcon) expandedIcon.innerHTML = '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" fill="currentColor"/>';
  updateMuteButtons();
  syncSiteMediaSessionState(); // NB-02: notificação vira "tocando" + posição
}

function onPause() {
  const btn = document.getElementById('playBtn'); if (btn) btn.textContent = '▶';
  const cover = document.getElementById('playerCover'); if (cover) cover.classList.remove('spinning');
  const expandedBtn = document.getElementById('expandedPlayBtn'); const expandedIcon = document.getElementById('expandedPlayIcon');
  if (expandedBtn) expandedBtn.classList.remove('playing');
  if (expandedIcon) expandedIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
  syncSiteMediaSessionState(); // NB-02: notificação vira "pausado"
}

async function onError(e) {
  if (!audio || !audio.error) return;
  const code = audio.error.code;
  if (code === MediaError.MEDIA_ERR_ABORTED) return;
  const message = getAudioErrorMessage(audio);
  console.error('[player] erro de áudio:', { code, message, src: audio.currentSrc || audio.src });
  if (currentStream && currentStream.source === 'full' && (code === MediaError.MEDIA_ERR_NETWORK || code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)) {
    try { await renewSignedUrl(); return; } catch (err) { console.warn('[player] renovação falhou:', err?.message); }
  }
  onPause();
  switch (code) {
    case MediaError.MEDIA_ERR_NETWORK: toast('Não foi possível acessar o arquivo de música.', '⚠'); break;
    case MediaError.MEDIA_ERR_DECODE: toast('O arquivo de música não pôde ser decodificado.', '⚠'); break;
    case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED: toast('Formato de áudio não suportado ou arquivo inexistente.', '⚠'); break;
    default: toast('Erro ao carregar áudio.', '⚠');
  }
}

function updatePlayingHighlight() {
  const current = currentTrackIdentity?.identity;
  document.querySelectorAll('.discography-track-card').forEach((card) => {
    const isPlaying = current && current === card.dataset.identity;
    card.classList.toggle('playing', !!isPlaying);
  });
}

function openExpandedPlayer(albumId, trackIndexOrId) {
  const track = findTrackByIndex(albumId, trackIndexOrId);
  if (!track || !track.id) { console.warn('[player] faixa sem id:', albumId, trackIndexOrId); toast('Faixa indisponível.', '⚠'); return; }
  window.location.href = `/player.html?id=${encodeURIComponent(track.id)}`;
}

function closeExpandedPlayer() {
  const modal = document.getElementById('expandedPlayerModal'); if (modal) modal.classList.remove('open');
  document.body.style.overflow = ''; playerQueue = []; playerQueueIndex = -1; clearRenewTimer();
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (fsEl) { if (document.exitFullscreen) document.exitFullscreen().catch(() => {}); else if (document.webkitExitFullscreen) document.webkitExitFullscreen(); }
}

function renderExpandedPlayerActions(albumId, trackIndex) {
  const wrap = document.getElementById('expandedPlayerActions'); if (!wrap) return;
  const album = findAlbum(albumId); const track = findTrackByIndex(albumId, trackIndex);
  if (!track) { wrap.innerHTML = ''; return; }
  if (isPremium()) { wrap.innerHTML = '<span class="expanded-access">✓ Premium: acesso completo</span>'; return; }
  if (isRented(albumId, trackIndex)) { wrap.innerHTML = '<span class="expanded-access">✓ Você alugou esta faixa</span>'; return; }
  wrap.innerHTML = `<button class="btn btn-primary btn-sm" type="button" id="expandedRentBtn">Alugar</button><button class="btn btn-ghost btn-sm" type="button" id="expandedPlansBtn">Assinar Premium</button>`;
  document.getElementById('expandedRentBtn')?.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openRentModal(albumId, trackIndex); });
  document.getElementById('expandedPlansBtn')?.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openModal('plansModal'); });
}

function syncExpandedPlayer(track, album, unlocked) {
  const title = document.getElementById('expandedPlayerTitle');
  const albumEl = document.getElementById('expandedPlayerAlbum');
  const cover = document.getElementById('expandedPlayerCover');
  const badge = document.getElementById('expandedPreviewBadge');
  if (title) title.textContent = track.title;
  if (albumEl) albumEl.textContent = `Joseph Matthos · ${album.title}`;
  const coverImg = track.coverUrl || album.coverImage || album.coverUrl;
  const safeCover = safeMediaUrl(coverImg);
  if (cover) {
    cover.innerHTML = '';
    if (safeCover) {
      const img = document.createElement('img'); img.src = safeCover; img.alt = album.title || 'Capa';
      img.style.width = '100%'; img.style.height = '100%'; img.style.objectFit = 'cover'; img.style.borderRadius = '12px';
      cover.appendChild(img);
    } else cover.textContent = album.coverInitials || album.cover || '♪';
  }
  const playerEl = document.querySelector('#expandedPlayerModal .music-player');
  if (playerEl) {
    if (safeCover) { playerEl.style.setProperty('--player-bg', `url('${safeCover}')`); playerEl.setAttribute('data-has-bg', '1'); }
    else { playerEl.style.removeProperty('--player-bg'); playerEl.removeAttribute('data-has-bg'); }
  }
  if (badge) badge.classList.toggle('visible', !unlocked);
  updateExpandedLikeButton(track);
}

function getTrackKeyFromCurrent() {
  if (!currentTrackIdentity) return null;
  const { albumId, trackIndex } = currentTrackIdentity;
  return { albumId, trackIndex, key: `jm_like_${albumId}_${trackIndex}` };
}

function updateExpandedLikeButton(track) {
  const btn = document.getElementById('expandedLikeBtn');
  if (!btn || !currentTrackIdentity) return;
  const key = `jm_like_${currentTrackIdentity.albumId}_${currentTrackIdentity.trackIndex}`;
  const liked = localStorage.getItem(key) === '1';
  btn.classList.toggle('liked', liked);
  btn.setAttribute('aria-pressed', liked ? 'true' : 'false');
  btn.setAttribute('title', liked ? 'Remover dos curtidos' : 'Curtir');
}

function renderTracklistPanel() {
  const container = document.getElementById('expandedLyricsContent'); if (!container) return;
  const panelTitle = document.getElementById('lyricsPanelTitle');
  if (panelTitle) panelTitle.textContent = 'Faixas do álbum';
  const albumId = currentTrackIdentity?.albumId || (playerQueue[playerQueueIndex]?.albumId);
  const album = albumId ? findAlbum(albumId) : null;
  const albumTracks = album ? resolveAlbumTracks(album) : [];
  if (!albumTracks.length) { container.innerHTML = '<p class="lyrics-empty">Nenhuma faixa encontrada.</p>'; return; }
  const currentId = currentTrackIdentity?.trackId || null;
  container.innerHTML = `<div class="album-tracklist-header"><span class="album-tracklist-title">${esc(album.title || 'Álbum')}</span><span class="album-tracklist-count">${albumTracks.length} faixa${albumTracks.length === 1 ? '' : 's'}</span></div><div class="album-tracklist">${albumTracks.map((t, i) => {
    const ti = Number(t.trackNumber ?? t.trackIndex) || 0;
    const isCurrent = currentId && t.id && String(t.id) === String(currentId);
    const isLiked = localStorage.getItem(`jm_like_${album.id}_${ti}`) === '1';
    const locked = isLocked(album.id, ti);
    return `<div class="album-track-item ${isCurrent ? 'playing' : ''}" role="button" tabindex="0" data-action="play-track-in-player" data-album="${esc(album.id)}" data-track-id="${esc(t.id)}" data-track-index="${ti}"><span class="album-track-index" aria-hidden="true"><span class="album-track-num">${i + 1}</span><svg class="album-track-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg></span><span class="album-track-info"><span class="album-track-title">${esc(t.title || '—')}</span><span class="album-track-artist">Joseph Matthos</span></span><span class="album-track-actions"><button class="album-track-action like ${isLiked ? 'liked' : ''}" type="button" data-action="like-track" data-album="${esc(album.id)}" data-track-index="${ti}" title="${isLiked ? 'Remover dos curtidos' : 'Curtir'}" aria-label="Curtir" aria-pressed="${isLiked ? 'true' : 'false'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></button><button class="album-track-action share" type="button" data-action="share-track" data-album="${esc(album.id)}" data-track-index="${ti}" title="Compartilhar" aria-label="Compartilhar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z"/></svg></button>${!locked ? `<span class="album-track-duration">${esc(t.duration || '—')}</span>` : `<button class="album-track-action unlock" type="button" data-action="open-rent" data-album="${esc(album.id)}" data-track-index="${ti}" title="Alugar" aria-label="Alugar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12c0-1.1.9-2 2-2V6c0-1.1-.9-2-2-2H4c-1.1 0-1.99.9-1.99 2v4c1.1 0 1.99.9 1.99 2s-.89 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2zm-4.42 4.8L13 14.62V17h-2v-6h2v2.38l2.58-2.18 1.42 1.4L14.42 15l2.58 2.4-1.42 1.4z"/></svg></button>`}</span><button class="album-track-action more" type="button" data-action="track-more" data-album="${esc(album.id)}" data-track-index="${ti}" title="Mais opções" aria-label="Mais opções"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" fill="currentColor"/></svg></button></div>`;
  }).join('')}</div>`;
}

function renderLyricsPanel() {
  const container = document.getElementById('expandedLyricsContent'); if (!container) return;
  const panelTitle = document.getElementById('lyricsPanelTitle');
  if (panelTitle) panelTitle.textContent = 'Letra';
  const albumId = currentTrackIdentity?.albumId; const trackIndex = currentTrackIdentity?.trackIndex;
  const track = albumId && currentTrackIdentity?.trackId ? findTrackByIndex(albumId, currentTrackIdentity.trackId) : (albumId && Number.isFinite(trackIndex) ? findTrackByIndex(albumId, trackIndex) : null);
  const lyrics = Array.isArray(track?.lyrics) ? track.lyrics : [];
  if (!lyrics.length) { container.innerHTML = '<p class="lyrics-empty">Esta faixa não tem letra cadastrada.</p>'; return; }
  container.innerHTML = lyrics.map((line, i) => `<button class="lyric-line" data-lyric-index="${i}" data-lyric-time="${Number(line.time) || 0}">${esc(line.text)}</button>`).join('');
}

function openPlaylistPlayer(playlistIndex) {
  const playlist = SITE.content?.playlists?.[playlistIndex];
  if (!playlist) return;
  const queue = resolvePlaylistTracks(playlist);
  if (!queue.length) { toast('Esta playlist não tem faixas válidas.', '⚠'); return; }
  const first = queue[0];
  const params = new URLSearchParams({
    id: String(first.track.id),
    playlist: String(playlistIndex)
  });
  window.location.assign(`/player.html?${params.toString()}`);
}

function openModal(id) { const el = document.getElementById(id); if (!el) return; el.style.zIndex = '800'; el.classList.add('open'); el.setAttribute('aria-hidden', 'false'); document.body.style.overflow = 'hidden'; }
function closeModal(id) { const el = document.getElementById(id); if (!el) return; el.classList.remove('open'); el.setAttribute('aria-hidden', 'true'); document.body.style.overflow = ''; }

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

window.__site = {
  get state() { return { ...SITE }; },
  get rentalPlans() { return SITE.rentalPlans.slice(); },
  get albumRentalPlans() { return SITE.albumRentalPlans.slice(); },
  get currentStream() { return currentStream ? { ...currentStream } : null; },
  async reload() { await loadUser(); applyContentToSite(); renderDiscography(); renderSpotifySections(); renderArtistHero(); renderArtistStats(); initCarousels(); applyArtistTabFilter(SITE.artistTab || 'todos'); },
  openManageModal,
  openRentModal, // Já estava aqui
  // ADICIONE ESTA NOVA FUNÇÃO:
  async rent(albumId, trackIndex, planId) {
    // Abre o modal
    openRentModal(albumId, trackIndex);
    // Define o plano
    _rentContext.planId = planId;
    // Dispara a confirmação
    await confirmRent();
  }
};
