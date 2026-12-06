// js/player.js — v33.6 (Curtida apenas no miniplayer)
'use strict';

const DEFAULT_COVER = '/assets/img/tema.webp';
const MAX_SHUFFLE_HISTORY = 50;
const MAX_PLAYLIST_TRACKS = 50;
const MAX_PLAYLIST_NAME = 100;
const AUDIO_PREPARE_TIMEOUT_MS = 20000;
const MAX_DATA_IMAGE_LENGTH = 2 * 1024 * 1024;
const ALLOWED_DATA_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

// ─── UTILS ───
function formatTime(secs) {
  const v = Number(secs);
  if (!Number.isFinite(v) || v < 0) return '0:00';
  return `${Math.floor(v/60)}:${String(Math.floor(v%60)).padStart(2, '0')}`;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}
function normalizeTrackId(v) {
  if (v == null || typeof v === 'object') return null;
  const id = String(v).trim();
  if (!id || id.length > 128) return null;
  return id;
}
function normalizeCoverUrl(url, fallback = DEFAULT_COVER) {
  if (typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith('data:image/')) {
    if (trimmed.length > MAX_DATA_IMAGE_LENGTH) return fallback;
    const semi = trimmed.indexOf(';');
    if (semi === -1) return fallback;
    const mime = trimmed.slice(5, semi).toLowerCase();
    if (!ALLOWED_DATA_IMAGE_TYPES.has(mime)) return fallback;
    return trimmed;
  }
  try {
    const p = new URL(trimmed, window.location.origin);
    if (p.protocol === 'https:' || (p.protocol === 'http:' && window.location.hostname === 'localhost')) return p.href;
  } catch {}
  return fallback;
}
function isValidTrack(t) {
  if (!t || typeof t !== 'object') return false;
  if (!normalizeTrackId(t.id)) return false;
  if (typeof t.title !== 'string' || !t.title.trim()) return false;
  if (t.artist !== undefined && typeof t.artist !== 'string') return false;
  if (t.durationSeconds !== undefined && t.durationSeconds !== null && (!Number.isFinite(t.durationSeconds) || t.durationSeconds < 0)) return false;
  if (t.albumId !== undefined && t.albumId !== null && !normalizeTrackId(t.albumId)) return false;
  return true;
}
function isValidPlaybackContext(ctx) {
  if (!ctx || typeof ctx !== 'object') return false;
  if (typeof ctx.type !== 'string' || !ctx.type) return false;
  if (!normalizeTrackId(ctx.id)) return false;
  if (!Array.isArray(ctx.tracks)) return false;
  return ctx.tracks.every(isValidTrack);
}
function formatDuration(sec, locked) {
  if (locked) return '🔒';
  if (sec === undefined || sec === null) return '--:--';
  if (sec === 0) return '0:00';
  return formatTime(sec);
}
function generateId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
function showToast(msg) {
  try {
    const ex = document.getElementById('playerToast');
    if (ex) ex.remove();
    const t = document.createElement('div');
    t.id = 'playerToast';
    t.textContent = msg;
    document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add('visible'));
    setTimeout(() => { t.classList.remove('visible'); setTimeout(() => t.remove(), 300); }, 2500);
  } catch (e) { console.warn('[player] Falha ao exibir toast:', e); }
}
function getLikeState(k) { try { return localStorage.getItem(k) === '1'; } catch { return false; } }
function setLikeState(k, v) { try { localStorage.setItem(k, v ? '1' : '0'); return true; } catch { return false; } }

class AlbumError extends Error {
  constructor(msg, reason) { super(msg); this.name = 'AlbumError'; this.reason = reason; }
}
const NON_FALLBACK_ALBUM_REASONS = new Set(['auth','rate-limit','integrity','unknown','server','network']);
const AUTH_ALBUM_CODES = new Set(['ALBUM_PRIVATE','ACCESS_DENIED','ACCESS_FORBIDDEN','SUBSCRIPTION_REQUIRED','PREMIUM_REQUIRED','FORBIDDEN']);

// ─── PLAYLIST STORAGE ───
function getPlaylists() {
  try {
    const data = JSON.parse(localStorage.getItem('jm_playlists') || '[]');
    if (!Array.isArray(data)) return [];
    const seen = new Set();
    const result = [];
    for (const p of data) {
      if (!p || typeof p !== 'object') continue;
      const id = typeof p.id === 'string' ? p.id.trim() : '';
      const name = typeof p.name === 'string' ? p.name.trim().substring(0, MAX_PLAYLIST_NAME) : '';
      if (!id || id.length > 128 || !name || seen.has(id)) continue;
      seen.add(id);
      if (!Array.isArray(p.tracks)) continue;
      const ts = new Set();
      const tracks = [];
      for (const t of p.tracks) {
        const tid = normalizeTrackId(t);
        if (!tid || ts.has(tid)) continue;
        ts.add(tid);
        tracks.push(tid);
        if (tracks.length >= MAX_PLAYLIST_TRACKS) break;
      }
      let coverUrl = '';
      try { coverUrl = normalizeCoverUrl(p.coverUrl, ''); } catch { coverUrl = ''; }
      result.push({ id, name, coverUrl, tracks });
    }
    return result;
  } catch { return []; }
}
function savePlaylists(pl) {
  try { localStorage.setItem('jm_playlists', JSON.stringify(pl)); return true; }
  catch { showToast('Erro ao salvar playlist.'); return false; }
}
function createPlaylistWithTrack(name, trackId) {
  const n = String(name || '').trim().substring(0, MAX_PLAYLIST_NAME);
  const tid = normalizeTrackId(trackId);
  if (!n || !tid) return null;
  const pl = getPlaylists();
  const p = { id: generateId(), name: n, tracks: [tid], coverUrl: '' };
  pl.push(p);
  if (!savePlaylists(pl)) return null;
  return p;
}
function createPlaylist(name) {
  const n = String(name || '').trim().substring(0, MAX_PLAYLIST_NAME);
  if (!n) return null;
  const pl = getPlaylists();
  const p = { id: generateId(), name: n, tracks: [], coverUrl: '' };
  pl.push(p);
  if (!savePlaylists(pl)) return null;
  return p;
}
function addTrackToPlaylist(id, trackId) {
  const pl = getPlaylists();
  const p = pl.find(x => x.id === id);
  const tid = normalizeTrackId(trackId);
  if (!p || !tid) return 'error';
  if (p.tracks.includes(tid)) return 'duplicate';
  if (p.tracks.length >= MAX_PLAYLIST_TRACKS) return 'limit_reached';
  p.tracks.push(tid);
  if (!savePlaylists(pl)) return 'error';
  return 'added';
}
function removePlaylist(id) {
  let pl = getPlaylists();
  if (!pl.some(p => p.id === id)) return false;
  pl = pl.filter(p => p.id !== id);
  return savePlaylists(pl);
}

// ─── ELS ───
const els = {
  container: document.getElementById('playerContainer'),
  cover: document.getElementById('playerCover'),
  title: document.getElementById('playerTitle'),
  artist: document.getElementById('playerArtist'),
  playBtn: document.getElementById('playBtn'),
  playIcon: document.getElementById('playIcon'),
  progressBar: document.getElementById('progressBar'),
  progressFill: document.getElementById('progressFill'),
  currentTime: document.getElementById('currentTime'),
  duration: document.getElementById('duration'),
  musicList: document.getElementById('musicList'),
  albumHeaderCover: document.getElementById('albumHeaderCover'),
  albumHeaderTitle: document.getElementById('albumHeaderTitle'),
  albumHeaderArtist: document.getElementById('albumHeaderArtist'),
  albumHeaderCount: document.getElementById('albumHeaderCount'),
  fullscreenBtn: document.getElementById('fullscreenBtn'),
  shuffleBtn: document.getElementById('shuffleBtn'),
  repeatBtn: document.getElementById('repeatBtn'),
  miniPlayer: document.getElementById('miniPlayer'),
  miniCover: document.getElementById('miniCover'),
  miniTitle: document.getElementById('miniTitle'),
  miniArtist: document.getElementById('miniArtist'),
  miniPlayBtn: document.getElementById('miniPlayBtn'),
  miniNextBtn: document.getElementById('miniNextBtn'),
  miniPrevBtn: document.getElementById('miniPrevBtn'),
  miniOpenBtn: document.getElementById('miniOpenBtn'),
  playlistsContainer: document.getElementById('playlistsContainer')
};

// ─── STATE ───
let currentAudio = null;
let currentTrackId = null;
let currentTrackMeta = null;
let currentPlaybackContext = null;
let selectedCatalogContext = null;

let shuffleQueue = [];
let shuffleHistory = [];
let shuffleHistoryIndex = -1;
let shuffleQueueContextKey = null;
let shuffleQueueVersion = 0;
let shuffleEnabled = false;
let repeatMode = 'off';

let playbackRequestId = 0;
let catalogRequestId = 0;
let navigationRequestId = 0;
let commitRequestId = 0;
let activeRestoreId = 0;
let playbackOwnerToken = 0;
let playbackOwnerOperationId = 0;
let manualPauseOperationId = 0;
let playbackAbortController = null;
let catalogAbortController = null;
let updateInterval = null;
let isBuffering = false;
let isBooted = false;

const snapshotRefs = new Map();

// ─── Propriedade da reprodução ───
function takePlaybackOwnership(operationId) {
  ++playbackOwnerToken;
  playbackOwnerOperationId = operationId;
  cancelPendingPreparation();
  return playbackOwnerToken;
}
function isPlaybackOwner(operationId, ownerToken) {
  return operationId === playbackOwnerOperationId &&
    (ownerToken === undefined || ownerToken === playbackOwnerToken);
}
function cancelPendingPreparation() {
  if (!playbackAbortController) return;
  try { playbackAbortController.abort(); } catch {}
  playbackAbortController = null;
}
function createPlaybackRequest() {
  cancelPendingPreparation();
  playbackAbortController = new AbortController();
  return playbackAbortController;
}
function createCatalogRequest() {
  if (catalogAbortController) { try { catalogAbortController.abort(); } catch {} }
  catalogAbortController = new AbortController();
  return catalogAbortController;
}
function safeDisposeAudio(audio) {
  if (!audio) return;
  if (audio === currentAudio) return;
  if ((snapshotRefs.get(audio) || 0) > 0) return;
  try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch {}
}
function registerSnapshot(snapshot) {
  const audio = snapshot?.audio;
  if (!audio) return;
  snapshotRefs.set(audio, (snapshotRefs.get(audio) || 0) + 1);
}
function releaseSnapshot(snapshot) {
  const audio = snapshot?.audio;
  if (!audio) return;
  if (snapshot.released) return;
  snapshot.released = true;
  const count = snapshotRefs.get(audio) || 0;
  if (count <= 1) snapshotRefs.delete(audio);
  else snapshotRefs.set(audio, count - 1);
}
function releaseAndDisposeSnapshot(snapshot) {
  if (!snapshot?.audio) return;
  const audio = snapshot.audio;
  releaseSnapshot(snapshot);
  safeDisposeAudio(audio);
}

async function fetchInBatches(ids, signal, fn, chunk = 3) {
  const out = [];
  for (let i = 0; i < ids.length; i += chunk) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    out.push(...(await Promise.all(ids.slice(i, i + chunk).map(id => fn(id, signal)))));
  }
  return out;
}
function contextKey(ctx) {
  return ctx ? `${ctx.type}:${ctx.id}` : null;
}
function generateShuffleQueue(tracks, currentId) {
  const seen = new Set();
  const idx = [];
  for (let i = 0; i < tracks.length; i++) {
    const id = String(tracks[i].id);
    if (id === String(currentId) || seen.has(id)) continue;
    seen.add(id);
    idx.push(i);
  }
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}
function initShuffleState(context, trackId) {
  shuffleQueueContextKey = contextKey(context);
  ++shuffleQueueVersion;
  if (!shuffleEnabled || !context || context.tracks.length <= 1) {
    shuffleQueue = [];
    shuffleHistory = trackId ? [String(trackId)] : [];
    shuffleHistoryIndex = trackId ? 0 : -1;
    return;
  }
  shuffleQueue = generateShuffleQueue(context.tracks, trackId);
  shuffleHistory = [String(trackId)];
  shuffleHistoryIndex = 0;
}
function shuffleQueueMatchesContext(expectedVersion) {
  if (!shuffleEnabled) return false;
  if (shuffleQueueContextKey === null) return false;
  if (shuffleQueueContextKey !== contextKey(currentPlaybackContext)) return false;
  if (expectedVersion !== undefined && expectedVersion !== shuffleQueueVersion) return false;
  return true;
}
function shouldAdvanceQueue(result) {
  if (!result || !result.committed) return false;
  if (result.playbackStarted) return true;
  return result.reason === 'not-allowed' || result.reason === 'manual-pause';
}
function setBuffering(value) {
  isBuffering = Boolean(value);
  if (els.container) els.container.classList.toggle('is-buffering', isBuffering);
}
function renderCurrentCatalog(highlightId = null) {
  const ctx = selectedCatalogContext || currentPlaybackContext;
  if (!ctx || !Array.isArray(ctx.tracks)) return;
  const belongs = highlightId != null && ctx.tracks.some(t => String(t.id) === String(highlightId));
  renderPlayerTrackList(ctx, belongs ? highlightId : null);
}
function setCatalogLoading(loading) {
  const targets = [els.musicList, document.getElementById('albumTracklistHeader')].filter(Boolean);
  for (const el of targets) {
    if (loading) {
      el.style.opacity = '0.5';
      el.style.pointerEvents = 'none';
      el.setAttribute('aria-busy', 'true');
    } else {
      el.style.opacity = '';
      el.style.pointerEvents = '';
      el.removeAttribute('aria-busy');
    }
  }
}

// ─── Sincronização de Curtida (Agora apenas no miniplayer) ───
function syncLikeUI(trackId, isLiked) {
  const miniLikeBtn = document.getElementById('miniLikeBtn');
  if (miniLikeBtn && currentTrackId === String(trackId)) {
    miniLikeBtn.classList.toggle('active', isLiked);
    miniLikeBtn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  }
}

// ─── Limpeza completa da UI ───
function clearPlayerUI() {
  try { if (els.title) els.title.textContent = 'Nenhuma faixa selecionada'; } catch (e) { console.warn(e); }
  try { if (els.artist) els.artist.textContent = ''; } catch (e) { console.warn(e); }
  try { if (els.cover) els.cover.src = DEFAULT_COVER; } catch (e) { console.warn(e); }
  try { if (els.container) els.container.style.setProperty('--player-bg', `url('${DEFAULT_COVER}')`); } catch (e) { console.warn(e); }
  try { if (els.miniCover) els.miniCover.style.backgroundImage = `url('${DEFAULT_COVER}')`; } catch (e) { console.warn(e); }
  try { if (els.miniTitle) els.miniTitle.textContent = ''; } catch (e) { console.warn(e); }
  try { if (els.miniArtist) els.miniArtist.textContent = ''; } catch (e) { console.warn(e); }
  try {
    if (els.playIcon) els.playIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
    if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  } catch (e) { console.warn(e); }
  try { resetProgressUI(); } catch (e) { console.warn(e); }
  try { const lc = document.getElementById('lyricsContent'); if (lc) lc.innerHTML = '<p class="lyrics-empty">Nenhuma letra sincronizada.</p>'; } catch (e) { console.warn(e); } // LYR-01
  try { if ('mediaSession' in navigator) navigator.mediaSession.metadata = null; } catch (e) { console.warn(e); }
}

async function restorePlaybackSnapshot(snapshot, operationId, restoreId, ownerToken) {
  if (!snapshot) return { restored: false, reason: 'no-snapshot' };

  const restoreIsCurrent = () =>
    isPlaybackOwner(operationId, ownerToken) &&
    operationId === commitRequestId &&
    (restoreId === undefined || restoreId === activeRestoreId);

  if (!restoreIsCurrent()) {
    releaseAndDisposeSnapshot(snapshot);
    return { restored: false, reason: 'restore-revoked-before-state' };
  }

  releaseSnapshot(snapshot);
  currentAudio = snapshot.audio;
  currentTrackId = snapshot.trackId;
  currentTrackMeta = snapshot.trackMeta;
  currentPlaybackContext = snapshot.playbackContext;

  try { setBuffering(false); } catch (e) { console.warn(e); }

  if (!snapshot.audio) {
    try { clearPlayerUI(); } catch (e) { console.warn(e); }
    try { renderCurrentCatalog(snapshot.trackId); } catch (e) { console.warn(e); }
    return { restored: true, playbackStarted: false };
  }

  if (snapshot.trackMeta) {
    try { updatePlayerUI(snapshot.trackMeta); } catch (e) { console.warn(e); }
    try { renderLyrics(snapshot.trackMeta); } catch (e) { console.warn(e); } // LYR-01: restaura a letra junto com o snapshot
  }
  try { renderCurrentCatalog(snapshot.trackId); } catch (e) { console.warn(e); }

  try {
    if (Number.isFinite(snapshot.currentTime) && snapshot.currentTime >= 0) {
      snapshot.audio.currentTime = snapshot.currentTime;
    }
  } catch {}
  try { updateProgressUI(); } catch (e) { console.warn(e); }

  if (snapshot.wasPaused) {
    try {
      if (els.playIcon) els.playIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
      if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    } catch {}
    return { restored: true, playbackStarted: false };
  }

  if (!restoreIsCurrent()) {
    return { restored: false, reason: 'restore-revoked-before-play' };
  }

  const result = await attemptPlay(snapshot.audio);

  if (!restoreIsCurrent()) {
    if (currentAudio !== snapshot.audio) {
      try { snapshot.audio.pause(); } catch {}
      safeDisposeAudio(snapshot.audio);
    }
    return { restored: false, reason: 'restore-revoked-after-play' };
  }

  return { restored: true, playbackStarted: result.started, reason: result.reason };
}

// ─── ABAS ───
const tabs = document.querySelectorAll('.mobile-tab');
const tabContents = document.querySelectorAll('.tab-content');
function updateTabState(activeTab) {
  const name = activeTab?.dataset.tab;
  if (!name) return;
  tabs.forEach(t => { const on = t === activeTab; t.classList.toggle('active', on); t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1; });
  tabContents.forEach(c => { const on = c.id === `tab-${name}`; c.classList.toggle('active', on); c.hidden = !on; });
  if (els.miniPlayer) els.miniPlayer.style.display = (name !== 'player' && currentTrackId) ? 'flex' : 'none';
  if (name === 'albums') renderAlbumsTab();
  if (name === 'playlists') renderPlaylistsTab();
  if (name === 'radio') renderRadioTab();
}
tabs.forEach(t => t.addEventListener('click', () => updateTabState(t)));
function switchTab(name) { const b = document.querySelector(`.mobile-tab[data-tab="${name}"]`); if (b) updateTabState(b); }

// ─── CATÁLOGO ───
async function renderAlbumsTab() {
  const container = document.getElementById('albumsList');
  if (!container) return;
  const ctrl = createCatalogRequest();
  const reqId = ++catalogRequestId;
  const loadingEl = document.createElement('p');
  loadingEl.style.cssText = 'text-align:center;color:#aaa;padding:1rem;';
  loadingEl.textContent = 'Carregando...';
  if (!container.querySelector('.album-card')) {
    container.innerHTML = '';
    container.appendChild(loadingEl);
  } else {
    container.setAttribute('aria-busy', 'true');
    container.style.opacity = '0.6';
  }
  try {
    const res = await fetch('/api/public', { signal: ctrl.signal });
    if (!res.ok) throw new Error('Falha de rede');
    const data = await res.json();
    if (reqId !== catalogRequestId) return;
    if (!data.ok || !Array.isArray(data.albums)) throw new Error('Falha.');
    container.innerHTML = '';
    data.albums.forEach(album => {
      if (!album || !normalizeTrackId(album.id)) return;
      if (typeof album.title !== 'string' || !album.title.trim()) return;
      const card = document.createElement('div');
      card.className = 'album-card';
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `Abrir álbum ${album.title}`);
      const img = document.createElement('img');
      img.src = normalizeCoverUrl(album.coverUrl); img.alt = '';
      const info = document.createElement('div'); info.className = 'album-info';
      const t = document.createElement('div'); t.className = 'album-title'; t.textContent = album.title;
      const s = document.createElement('div'); s.className = 'album-sub'; s.textContent = `${album.tracks?.length || 0} faixas`;
      info.append(t, s); card.append(img, info);
      card.addEventListener('click', () => window.abrirAlbum(album.id));
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); window.abrirAlbum(album.id); } });
      container.appendChild(card);
    });
  } catch (e) {
    if (e.name === 'AbortError' || reqId !== catalogRequestId) return;
    if (!container.querySelector('.album-card')) {
      container.innerHTML = `<p style="color:var(--danger);text-align:center;">${esc(e.message)}</p>`;
    } else {
      showToast(e.message || 'Falha ao carregar catálogo.');
    }
  } finally {
    if (reqId === catalogRequestId) {
      container.removeAttribute('aria-busy');
      container.style.opacity = '';
    }
  }
}

function renderPlaylistsTab() {
  const c = els.playlistsContainer; if (!c) return;
  const pl = getPlaylists(); c.innerHTML = '';
  const h = document.createElement('div'); h.className = 'playlist-header';
  const t = document.createElement('h2'); t.textContent = 'Minhas Playlists'; h.appendChild(t);
  const b = document.createElement('button'); b.className = 'btn-new-playlist'; b.textContent = '+ Nova';
  b.setAttribute('aria-label', 'Criar nova playlist');
  b.addEventListener('click', () => window.criarPlaylistModal()); h.appendChild(b); c.appendChild(h);
  if (!pl.length) {
    const p = document.createElement('p'); p.style.cssText = 'text-align:center;color:#aaa;padding:2rem;';
    p.textContent = 'Nenhuma playlist criada.'; c.appendChild(p); return;
  }
  pl.forEach(p => {
    const card = document.createElement('div'); card.className = 'playlist-card';
    const info = document.createElement('div'); info.className = 'playlist-info';
    info.setAttribute('role', 'button');
    info.setAttribute('tabindex', '0');
    info.setAttribute('aria-label', `Abrir playlist ${p.name}`);
    const t = document.createElement('h3'); t.textContent = p.name;
    const s = document.createElement('p'); s.textContent = `${p.tracks.length} faixas`;
    info.append(t, s);
    info.addEventListener('click', () => window.abrirPlaylist(p.id));
    info.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); window.abrirPlaylist(p.id); } });
    const d = document.createElement('button'); d.className = 'playlist-delete-btn'; d.title = 'Excluir'; d.setAttribute('aria-label', `Excluir playlist ${p.name}`); d.textContent = '🗑️';
    d.addEventListener('click', (e) => { e.stopPropagation(); window.deletarPlaylist(p.id); });
    card.append(info, d); c.appendChild(card);
  });
}

window.criarPlaylistModal = () => {
  const n = prompt('Nome da nova playlist:');
  if (n && n.trim()) { const c = createPlaylist(n); if (c) { renderPlaylistsTab(); showToast('Playlist criada!'); } else showToast('Erro.'); }
};
window.deletarPlaylist = (id) => {
  if (confirm('Excluir esta playlist?')) { if (removePlaylist(id)) { renderPlaylistsTab(); showToast('Excluída.'); } else showToast('Erro.'); }
};

window.editarCapaPlaylist = (id) => {
  const pl = getPlaylists(); 
  const p = pl.find(x => x.id === id); 
  if (!p) return;

  document.getElementById('editCoverModalOverlay')?.remove();

  const ov = document.createElement('div'); 
  ov.className = 'playlist-modal-overlay'; 
  ov.id = 'editCoverModalOverlay';
  ov.setAttribute('role', 'dialog'); 
  ov.setAttribute('aria-modal', 'true'); 
  ov.setAttribute('aria-label', 'Editar Capa da Playlist');

  const m = document.createElement('div'); 
  m.className = 'playlist-modal';
  
  const h = document.createElement('h3'); 
  h.textContent = 'Editar Capa'; 
  m.appendChild(h);

  const form = document.createElement('div');
  form.style.display = 'flex';
  form.style.flexDirection = 'column';
  form.style.gap = '1rem';

  const urlGroup = document.createElement('div');
  urlGroup.className = 'form-group';
  const urlLabel = document.createElement('label');
  urlLabel.textContent = 'URL da Imagem';
  const urlInput = document.createElement('input');
  urlInput.type = 'text';
  urlInput.placeholder = 'https://...';
  urlInput.value = p.coverUrl || '';
  urlGroup.append(urlLabel, urlInput);
  form.appendChild(urlGroup);

  const uploadBtn = document.createElement('button');
  uploadBtn.className = 'btn btn-outline';
  uploadBtn.type = 'button';
  uploadBtn.innerHTML = '📁 Escolher do Dispositivo';
  uploadBtn.style.width = '100%';
  
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.style.display = 'none';
  
  uploadBtn.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const mime = typeof file.type === 'string' ? file.type.toLowerCase() : '';
    if (!mime.startsWith('image/')) { showToast('Arquivo não é uma imagem.'); fileInput.value = ''; return; }
    if (mime === 'image/svg+xml') { showToast('SVG não é permitido. Use PNG, JPEG ou WebP.'); fileInput.value = ''; return; }
    if (file.size > 2 * 1024 * 1024) { showToast('Imagem muito grande (máx 2MB).'); fileInput.value = ''; return; }
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        if (typeof ev.target?.result !== 'string') { showToast('Falha ao ler imagem.'); return; }
        const normalized = normalizeCoverUrl(ev.target.result, '');
        if (!normalized) { showToast('Formato de imagem não suportado.'); return; }
        const probe = new Image();
        probe.onload = () => {
          try {
            if (probe.naturalWidth > 4096 || probe.naturalHeight > 4096) {
              showToast('Dimensões de imagem muito grandes.');
              return;
            }
            urlInput.value = normalized;
            showToast('Imagem carregada!');
          } catch { showToast('Falha ao processar imagem.'); }
        };
        probe.onerror = () => { showToast('Arquivo de imagem inválido ou corrompido.'); };
        probe.src = normalized;
      } catch { showToast('Falha ao ler imagem.'); }
    };
    reader.onerror = () => { showToast('Falha ao ler imagem.'); };
    reader.readAsDataURL(file);
  });

  form.append(uploadBtn, fileInput);
  m.appendChild(form);

  const ac = document.createElement('div'); 
  ac.className = 'playlist-modal-actions';
  
  const cb = document.createElement('button'); 
  cb.textContent = 'Cancelar'; 
  cb.addEventListener('click', () => ov.remove());
  
  const sb = document.createElement('button'); 
  sb.className = 'save'; 
  sb.textContent = 'Salvar'; 
  sb.addEventListener('click', () => {
    const newUrl = urlInput.value.trim();
    p.coverUrl = normalizeCoverUrl(newUrl, '');
    if (savePlaylists(pl)) { showToast('Capa atualizada!'); ov.remove(); window.abrirPlaylist(id); }
    else showToast('Erro ao salvar.');
  });

  ac.append(cb, sb); 
  m.appendChild(ac); 
  ov.appendChild(m); 
  document.body.appendChild(ov);
};

window.abrirModalAdicionarPlaylist = (trackId) => {
  document.getElementById('playlistModalOverlay')?.remove();
  const pl = getPlaylists();
  const ov = document.createElement('div'); ov.className = 'playlist-modal-overlay'; ov.id = 'playlistModalOverlay';
  ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Adicionar à playlist');
  const m = document.createElement('div'); m.className = 'playlist-modal';
  const h = document.createElement('h3'); h.textContent = 'Adicionar à Playlist'; m.appendChild(h);
  if (!pl.length) { const p = document.createElement('p'); p.style.color = '#aaa'; p.textContent = 'Nenhuma playlist.'; m.appendChild(p); }
  else {
    const l = document.createElement('div'); l.className = 'playlist-tracks-list';
    pl.forEach(p => {
      const card = document.createElement('div'); card.className = 'playlist-card'; card.style.padding = '0.5rem';
      card.setAttribute('role', 'button'); card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `Adicionar em ${p.name}`);
      const info = document.createElement('div'); info.className = 'playlist-info';
      const t = document.createElement('h3'); t.style.fontSize = '0.9rem'; t.textContent = p.name; info.appendChild(t);
      card.appendChild(info);
      card.addEventListener('click', () => window.adicionarTrackPlaylist(p.id, trackId));
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); window.adicionarTrackPlaylist(p.id, trackId); } });
      l.appendChild(card);
    });
    m.appendChild(l);
  }
  const ac = document.createElement('div'); ac.className = 'playlist-modal-actions';
  const cb = document.createElement('button'); cb.textContent = 'Cancelar'; cb.addEventListener('click', () => ov.remove());
  const sb = document.createElement('button'); sb.className = 'save'; sb.textContent = '+ Nova'; sb.addEventListener('click', () => window.criarPlaylistEAdicionar(trackId));
  ac.append(cb, sb); m.appendChild(ac); ov.appendChild(m); document.body.appendChild(ov);
};
window.adicionarTrackPlaylist = (id, trackId) => {
  const s = addTrackToPlaylist(id, trackId); document.getElementById('playlistModalOverlay')?.remove();
  if (s === 'added') showToast('Adicionado!'); else if (s === 'duplicate') showToast('Já está na playlist.');
  else if (s === 'limit_reached') showToast(`Limite de ${MAX_PLAYLIST_TRACKS}.`); else showToast('Erro.');
};
window.criarPlaylistEAdicionar = (trackId) => {
  document.getElementById('playlistModalOverlay')?.remove();
  const n = prompt('Nome da nova playlist:');
  if (n && n.trim()) { const p = createPlaylistWithTrack(n, trackId); if (p) { renderPlaylistsTab(); showToast('Playlist criada!'); } else showToast('Erro.'); }
};

// ─── LISTA DE MÚSICAS (Sem botão de curtir) ───
function renderPlayerTrackList(context, currentId) {
  if (!els.musicList) return;
  els.musicList.replaceChildren();
  if (els.albumHeaderCount) els.albumHeaderCount.textContent = `${context.tracks.length} faixas`;
  context.tracks.forEach((track, index) => {
    const item = document.createElement('div'); item.className = 'music-item';
    item.setAttribute('data-track-id', track.id);
    if (String(track.id) === String(currentId)) item.classList.add('playing');
    
    const nc = document.createElement('div'); nc.className = 'music-item-number';
    nc.style.cssText = 'display:flex;align-items:center;gap:12px;width:auto;min-width:60px;';
    const num = document.createElement('span'); num.className = 'num-text'; num.textContent = index + 1; num.style.cssText = 'width:20px;text-align:center;';
    const ph = document.createElement('span'); ph.className = 'play-hover'; ph.textContent = '▶'; ph.style.cssText = 'width:20px;text-align:center;';
    const img = document.createElement('img');
    img.src = normalizeCoverUrl(track.coverUrl); img.alt = '';
    img.style.cssText = 'width:40px;height:40px;border-radius:4px;object-fit:cover;flex-shrink:0;';
    img.onerror = () => { img.onerror = null; img.src = DEFAULT_COVER; };
    nc.append(num, ph, img);
    
    const info = document.createElement('div'); info.className = 'music-item-info';
    const t = document.createElement('div'); t.className = 'music-item-title'; t.textContent = track.title || 'Faixa sem título';
    const a = document.createElement('div'); a.className = 'music-item-artist';
    a.appendChild(document.createTextNode(track.artist || 'Joseph Matthos'));
    if (track.isrc) { const s = document.createElement('span'); s.className = 'music-item-isrc'; s.textContent = `ISRC: ${track.isrc}`; a.appendChild(s); }
    info.append(t, a);
    
    const act = document.createElement('div'); act.className = 'music-item-actions';
    
    // Botão Curtir (Coração) REMOVIDO daqui
    
    const d = document.createElement('span'); d.className = 'music-item-duration';
    d.textContent = formatDuration(track.durationSeconds, track.locked); act.appendChild(d);
    
    const mb = document.createElement('button'); mb.className = 'action-icon';
    mb.setAttribute('aria-label', 'Mais opções');
    mb.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>`;
    mb.addEventListener('click', (e) => { e.stopPropagation(); openOptionsMenu(track, mb); });
    act.appendChild(mb);
    
    // ESTRUTURA ORIGINAL MANTIDA PARA O CSS
    item.append(nc, info, act);
    item.addEventListener('click', () => window.tocarMusicaDaLista(String(track.id), 'user'));
    els.musicList.appendChild(item);
  });
}

function openOptionsMenu(track, anchorEl) {
  document.getElementById('trackOptionsMenu')?.remove();
  const m = document.createElement('div'); m.id = 'trackOptionsMenu'; m.className = 'track-options-menu';
  m.setAttribute('role', 'menu');
  const url = `${location.origin}/player.html?id=${encodeURIComponent(track.id)}`;
  
  m.innerHTML = `
    <button role="menuitem" data-action="share">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
      Compartilhar
    </button>
    <button role="menuitem" data-action="copy">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
      Copiar Link
    </button>
    <button role="menuitem" data-action="rent">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 12c0-1.1.9-2 2-2V6c0-1.1-.9-2-2-2H4c-1.1 0-1.99.9-1.99 2v4c1.1 0 1.99.9 1.99 2s-.89 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2z"/></svg>
      Alugar Faixa
    </button>
    <button role="menuitem" data-action="playlist">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
      Adicionar à Playlist
    </button>
  `;
  
  document.body.appendChild(m);
  const r = anchorEl.getBoundingClientRect(); const mr = m.getBoundingClientRect();
  m.style.top = `${Math.max(10, Math.min(r.bottom + 6, window.innerHeight - mr.height - 10))}px`;
  m.style.left = `${Math.max(10, Math.min(r.right - mr.width, window.innerWidth - mr.width - 10))}px`;
  const cleanup = () => { m.remove(); document.removeEventListener('click', close); document.removeEventListener('keydown', kd); };
  const close = (e) => { if (!m.contains(e.target) && e.target !== anchorEl) cleanup(); };
  const kd = (e) => { if (e.key === 'Escape') cleanup(); };
  setTimeout(() => { document.addEventListener('click', close); document.addEventListener('keydown', kd); }, 0);
  m.querySelectorAll('button[data-action]').forEach(b => {
    b.addEventListener('click', async (ev) => {
      ev.stopPropagation(); const a = b.dataset.action;
      if (a === 'share') { if (navigator.share) { try { await navigator.share({ title: track.title, url }); } catch {} } else if (navigator.clipboard) { try { await navigator.clipboard.writeText(url); showToast('Link copiado!'); } catch { showToast('Erro.'); } } }
      else if (a === 'copy') { if (navigator.clipboard) { try { await navigator.clipboard.writeText(url); showToast('Link copiado!'); } catch { showToast('Erro.'); } } }
      else if (a === 'rent') { openRentModalForTrack(track); }
      else if (a === 'playlist') { window.abrirModalAdicionarPlaylist(track.id); }
      cleanup();
    });
  });
}

// ─── MEDIA SESSION ───
function updateMediaSessionMetadata(meta) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    const cover = normalizeCoverUrl(meta.coverUrl);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta.title || 'Sem título', artist: meta.artist || 'Joseph Matthos', album: meta.albumTitle || 'Álbum',
      artwork: [96,128,192,256,384,512].map(s => ({ src: cover, sizes: `${s}x${s}` }))
    });
  } catch (e) { console.warn('[MediaSession]', e); }
}

function requestPlay() {
  if (!currentAudio || !currentAudio.src) {
    if (currentTrackId) {
      playTrack(currentTrackId);
    } else {
      showToast('Selecione uma faixa para tocar.');
      switchTab('albums');
    }
    return;
  }
  const op = ++commitRequestId;
  takePlaybackOwnership(op);
  attemptPlay(currentAudio);
}
function requestPause() {
  if (!currentAudio) return;
  manualPauseOperationId = playbackOwnerOperationId || commitRequestId;
  cancelPendingPreparation();
  if (!currentAudio.paused) { try { currentAudio.pause(); } catch {} }
}
function requestTogglePlay() {
  if (!currentAudio || !currentAudio.src) { requestPlay(); return; }
  if (!currentAudio.paused) { requestPause(); return; }
  requestPlay();
}

function setupMediaSessionHandlers() {
  if (!('mediaSession' in navigator)) return;
  // MS-01 (04/12/2026 — "todos os botões nas notificações"): conjunto
  // completo de ações — a notificação de mídia do Android/Chrome passa a
  // oferecer e responder: play, pause, anterior, próxima, -10s, +10s,
  // seek-to (arrastar na notificação) e stop.
  [['play', () => requestPlay()],
   ['pause', () => requestPause()],
   ['nexttrack', () => window.playerNext(false)],
   ['previoustrack', () => window.playerPrev()],
   ['seekbackward', (d) => { if (currentAudio && Number.isFinite(currentAudio.duration)) { currentAudio.currentTime = Math.max(0, currentAudio.currentTime - (Number(d.seekOffset) || 10)); updateProgressUI(); updatePositionState(); } }],
   ['seekforward', (d) => { if (currentAudio && Number.isFinite(currentAudio.duration)) { currentAudio.currentTime = Math.min(currentAudio.duration, currentAudio.currentTime + (Number(d.seekOffset) || 10)); updateProgressUI(); updatePositionState(); } }],
   ['seekto', (d) => {
     if (currentAudio && Number.isFinite(currentAudio.duration) && Number.isFinite(d.seekTime)) {
       currentAudio.currentTime = Math.max(0, Math.min(currentAudio.duration, Number(d.seekTime)));
       updateProgressUI();
       updatePositionState();
     }
   }],
   ['stop', () => requestPause()]
  ].forEach(([a, h]) => { try { navigator.mediaSession.setActionHandler(a, h); } catch {} });
}

// MS-01: espelha a posição real do áudio para a notificação do sistema
// (barra de progresso arrastável na tela de bloqueio/quick settings).
function updatePositionState() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  if (!currentAudio || !Number.isFinite(currentAudio.duration) || currentAudio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: currentAudio.duration,
      playbackRate: currentAudio.playbackRate || 1,
      position: Math.max(0, Math.min(currentAudio.currentTime || 0, currentAudio.duration))
    });
  } catch (e) { /* estado mudou entre frames — ignora */ }
}

function syncMediaSessionState() {
  if (!('mediaSession' in navigator)) return;
  try { navigator.mediaSession.playbackState = currentAudio && !currentAudio.paused ? 'playing' : 'paused'; } catch {}
  updatePositionState();
}

// ─── UI UPDATERS ───
// P-06 (auditoria 04/12/2026): estado de erro persistente do player.
// Antes, uma falha na preparação (áudio ausente, rede, álbum) deixava a UI
// presa em "Carregando faixa..." — só um toast efêmero avisava o usuário.
function showPlayerLoadError(err) {
  const meta = err && err.trackMeta ? err.trackMeta : null;
  try { setBuffering(false); } catch (e) { /* noop */ }
  clearInterval(updateInterval);
  if (els.title) {
    els.title.textContent = meta && meta.title
      ? meta.title
      : 'Não foi possível carregar a faixa';
  }
  if (els.artist) {
    els.artist.textContent = 'Falha ao carregar o áudio — tente novamente ou escolha outra faixa.';
  }
  if (els.playIcon) els.playIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
  if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  try { resetProgressUI(); } catch (e) { /* noop */ }
  if (els.miniTitle) els.miniTitle.textContent = meta && meta.title ? meta.title : '—';
  if (els.miniArtist) els.miniArtist.textContent = 'Falha ao carregar';
}

function updatePlayerUI(meta) {
  if (!meta) return;
  const c = normalizeCoverUrl(meta.coverUrl);
  if (els.title) els.title.textContent = meta.title;
  if (els.artist) els.artist.textContent = `${meta.artist || 'Joseph Matthos'} · ${meta.albumTitle || ''}`;
  if (els.cover) els.cover.src = c;
  if (els.container) els.container.style.setProperty('--player-bg', `url('${c}')`);
  if (els.miniCover) els.miniCover.style.backgroundImage = `url('${c}')`;
  if (els.miniTitle) els.miniTitle.textContent = meta.title;
  if (els.miniArtist) els.miniArtist.textContent = meta.artist || 'Joseph Matthos';
  // Espelho na aba Rádio (mesma faixa, cara de player).
  const radioCoverEl = document.getElementById('radioCover');
  if (radioCoverEl) radioCoverEl.src = c;
  const radioTitleEl = document.getElementById('radioTitle');
  if (radioTitleEl) radioTitleEl.textContent = meta.title;
  const radioStatusEl = document.getElementById('radioStatus');
  if (radioStatusEl) radioStatusEl.textContent = radioIsActive() && radioTrackTotal
    ? `${meta.artist || 'Joseph Matthos'} · rádio com ${radioTrackTotal} faixas na fila`
    : `${meta.artist || 'Joseph Matthos'} · ${meta.albumTitle || ''}`;
  
  // Atualiza o coração no miniplayer
  const lk = getLikeState(`jm_like_${meta.id}`);
  syncLikeUI(meta.id, lk);

  const miniMuteBtn = document.getElementById('miniMuteBtn');
  if (miniMuteBtn) {
    const isMuted = currentAudio ? currentAudio.muted : false;
    miniMuteBtn.innerHTML = isMuted
      ? `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>`
      : `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`;
  }
  updateMediaSessionMetadata(meta);
}
function resetProgressUI() {
  if (els.progressFill) els.progressFill.style.width = '0%';
  if (els.currentTime) els.currentTime.textContent = '0:00';
  if (els.duration) els.duration.textContent = '0:00';
  const mainRing = document.getElementById('progressRingCircle');
  if (mainRing) { const c = 2 * Math.PI * 40; mainRing.style.strokeDashoffset = c; }
  const miniRing = document.getElementById('miniProgressRingCircle');
  if (miniRing) { const c = 2 * Math.PI * 22; miniRing.style.strokeDashoffset = c; }
  const radioFill = document.getElementById('radioProgressFill');
  if (radioFill) radioFill.style.width = '0%';
  const radioCur = document.getElementById('radioCurrentTime');
  if (radioCur) radioCur.textContent = '0:00';
  const radioDur = document.getElementById('radioDuration');
  if (radioDur) radioDur.textContent = '0:00';
  const radioBar = document.getElementById('radioProgressBar');
  if (radioBar) {
    radioBar.setAttribute('aria-valuenow', 0);
    radioBar.setAttribute('aria-valuetext', '0:00 de 0:00');
  }
  if (els.progressBar) {
    els.progressBar.setAttribute('aria-valuenow', 0);
    els.progressBar.setAttribute('aria-valuetext', '0:00 de 0:00');
  }
}
function updateProgressUI() {
  if (!currentAudio) return;
  const s = currentAudio.currentTime || 0;
  const d = currentAudio.duration || 0;
  const percent = d > 0 ? s / d : 0;
  if (els.progressFill) els.progressFill.style.width = `${percent * 100}%`;
  if (els.currentTime) els.currentTime.textContent = formatTime(s);
  if (els.duration) els.duration.textContent = formatTime(d);
  const mainRing = document.getElementById('progressRingCircle');
  if (mainRing) { const c = 2 * Math.PI * 40; mainRing.style.strokeDashoffset = c - (percent * c); }
  const miniRing = document.getElementById('miniProgressRingCircle');
  if (miniRing) { const c = 2 * Math.PI * 22; miniRing.style.strokeDashoffset = c - (percent * c); }
  // Espelho da aba Rádio.
  const radioFill = document.getElementById('radioProgressFill');
  if (radioFill) radioFill.style.width = `${percent * 100}%`;
  const radioCur = document.getElementById('radioCurrentTime');
  if (radioCur) radioCur.textContent = formatTime(s);
  const radioDur = document.getElementById('radioDuration');
  if (radioDur) radioDur.textContent = formatTime(d);
  const radioBar = document.getElementById('radioProgressBar');
  if (radioBar) {
    radioBar.setAttribute('aria-valuenow', d > 0 ? Math.round(percent * 100) : 0);
    radioBar.setAttribute('aria-valuetext', `${formatTime(s)} de ${formatTime(d)}`);
  }
  if (els.progressBar) {
    els.progressBar.setAttribute('aria-valuenow', d > 0 ? Math.round(percent * 100) : 0);
    els.progressBar.setAttribute('aria-valuetext', `${formatTime(s)} de ${formatTime(d)}`);
  }
}
function attemptPlay(audioEl) {
  if (!audioEl || !audioEl.src) return Promise.resolve({ started: false, reason: 'no-src' });
  if (!audioEl.paused) return Promise.resolve({ started: true, reason: 'already-playing' });
  let playPromise;
  try { playPromise = audioEl.play(); }
  catch (syncErr) {
    console.error('[player] play() lançou sincronamente:', syncErr);
    showToast('Não foi possível iniciar a reprodução.');
    return Promise.resolve({ started: false, reason: 'failed' });
  }
  if (!playPromise || typeof playPromise.then !== 'function') {
    return Promise.resolve({ started: !audioEl.paused, reason: audioEl.paused ? 'play-no-promise' : 'started' });
  }
  return playPromise
    .then(() => ({ started: true, reason: 'started' }))
    .catch(err => {
      if (err.name === 'AbortError') return { started: false, reason: 'aborted' };
      if (err.name === 'NotAllowedError') { showToast('Toque em play para iniciar.'); return { started: false, reason: 'not-allowed' }; }
      console.error('[player] Falha ao iniciar reprodução:', err);
      showToast('Não foi possível iniciar a reprodução.');
      return { started: false, reason: 'failed' };
    });
}

// ─── LYR-01: LETRA SINCRONIZADA ───
function renderLyrics(meta) {
  const container = document.getElementById('lyricsContent');
  if (!container) return;
  const lyrics = Array.isArray(meta?.lyrics) ? meta.lyrics : [];
  if (!lyrics.length) {
    container.innerHTML = '<p class="lyrics-empty">Nenhuma letra cadastrada.</p>';
    return;
  }
  container.innerHTML = lyrics.map((line, i) =>
    `<button type="button" class="lyric-line" data-lyric-index="${i}" data-lyric-time="${Number(line?.time) || 0}">${esc(line?.text)}</button>`
  ).join('');
  syncLyricsHighlight();
}

// Destaca a linha da letra correspondente ao tempo atual do áudio.
// Letras sem timestamp (time=null → data-lyric-time=0) não são destacadas:
// sem marcação de tempo não há como saber qual linha toca em cada momento.
function syncLyricsHighlight() {
  const container = document.getElementById('lyricsContent');
  if (!container) return;
  const lines = container.querySelectorAll('.lyric-line');
  if (!lines.length) return;
  const lyrics = Array.isArray(currentTrackMeta?.lyrics) ? currentTrackMeta.lyrics : [];
  const hasTimestamps = lyrics.some((l) => (Number(l?.time) || 0) > 0);
  const t = currentAudio?.currentTime || 0;
  let active = -1;
  if (hasTimestamps) {
    for (let i = 0; i < lyrics.length && i < lines.length; i++) {
      if ((Number(lyrics[i]?.time) || 0) <= t) active = i;
      else break;
    }
  }
  lines.forEach((line, i) => line.classList.toggle('active', i === active));
  if (active >= 0 && lines[active].scrollIntoView) {
    try { lines[active].scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignora */ }
  }
}

// ─── AUDIO LISTENERS ───
function attachPlaybackListeners(a) {
  a.addEventListener('play', () => {
    if (a !== currentAudio) return;
    if (els.playIcon) els.playIcon.innerHTML = '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" fill="currentColor"/>';
    if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
    const radioPlayIcon = document.getElementById('radioPlayIcon');
    if (radioPlayIcon) radioPlayIcon.innerHTML = '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" fill="currentColor"/>';
    clearInterval(updateInterval);
    updateInterval = setInterval(() => { if (a !== currentAudio) return; updateProgressUI(); }, 250);
    syncMediaSessionState(); // MS-01: notificação vira "tocando" + posição
  });
  a.addEventListener('pause', () => {
    if (a !== currentAudio) return;
    if (els.playIcon) els.playIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
    if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    const radioPlayIcon = document.getElementById('radioPlayIcon');
    if (radioPlayIcon) radioPlayIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
    clearInterval(updateInterval);
    setBuffering(false);
    try { updateProgressUI(); } catch (e) { console.warn(e); }
    syncMediaSessionState(); // MS-01: notificação vira "pausado" + posição
  });
  a.addEventListener('loadedmetadata', () => { if (a === currentAudio) { if (els.duration) els.duration.textContent = formatTime(a.duration); updateProgressUI(); updatePositionState(); } });
  a.addEventListener('seeked', () => { if (a === currentAudio) { updateProgressUI(); updatePositionState(); try { syncLyricsHighlight(); } catch (e) { console.warn(e); } } }); // MS-01 + LYR-01
  a.addEventListener('ratechange', () => { if (a === currentAudio) updatePositionState(); }); // MS-01
  a.addEventListener('timeupdate', () => { // LYR-01: mantém a letra sincronizada com a reprodução
    if (a !== currentAudio) return;
    try { syncLyricsHighlight(); } catch (e) { console.warn(e); }
  });
  a.addEventListener('ended', () => { if (a === currentAudio) window.playerNext(true); });
  a.addEventListener('waiting', () => { if (a === currentAudio) setBuffering(true); });
  a.addEventListener('playing', () => { if (a === currentAudio) setBuffering(false); });
  a.addEventListener('canplay', () => { if (a === currentAudio) setBuffering(false); });
  a.addEventListener('stalled', () => { if (a === currentAudio) { console.warn('[player] Stream stalled'); setBuffering(true); } });
  a.addEventListener('error', () => {
    if (a !== currentAudio) return;
    const code = a.error?.code || 0;
    setBuffering(false);
    if (code === 2) { console.warn('[player] Erro de rede (transitório):', a.error); showToast('Conexão instável.'); return; }
    console.warn(`[player] Erro de mídia (code=${code}):`, a.error);
    showToast('Falha na reprodução.');
    if (els.playIcon) els.playIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
    if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    clearInterval(updateInterval);
  });
}

// ─── FASE 1: PREPARE ───
async function prepareTrack(trackId, { contextHint, signal, allowAlbumFallback = true }) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  let createdAudio = null;
  // P-06 (auditoria 04/12/2026): em caso de falha, a meta já buscada é
  // anexada ao erro para que a UI mostre o título real em vez de ficar
  // presa em "Carregando faixa...".
  let trackMeta = null;
  try {
    const res = await fetch(`/api/public?track=${encodeURIComponent(trackId)}`, { signal });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (!res.ok) throw new Error('Falha de rede');
    const meta = await res.json();
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (!meta.ok || !isValidTrack(meta)) throw new Error(meta.error || 'Dados inválidos.');
    if (normalizeTrackId(meta.id) !== trackId) throw new Error('ID incompatível.');

    trackMeta = { ...meta, coverUrl: normalizeCoverUrl(meta.coverUrl) };
    // LYR-01 (05/12/2026): preserva a letra vinda da API no meta do player.
    // O spread acima já a copia; o guard explícito documenta o contrato e
    // mantém a letra caso o spread seja substituído por campos nomeados.
    if (Array.isArray(meta.lyrics)) trackMeta.lyrics = meta.lyrics;
    let playbackContext = null;

    if (contextHint && isValidPlaybackContext(contextHint)) {
      const ct = contextHint.tracks.find(t => String(t.id) === String(trackId));
      if (ct) {
        playbackContext = contextHint;
        trackMeta.coverUrl = normalizeCoverUrl(ct.coverUrl, trackMeta.coverUrl);
        if (ct.albumTitle) trackMeta.albumTitle = ct.albumTitle;
      } else console.warn('[player] contextHint não contém a faixa; buscando álbum.');
    } else if (contextHint) {
      console.warn('[player] contextHint inválido; ignorado.');
    }

    if (!playbackContext && allowAlbumFallback) {
      const albumId = normalizeTrackId(meta.albumId);
      if (albumId) {
        try {
          const ar = await fetch(`/api/public?album=${encodeURIComponent(albumId)}`, { signal });
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          if (ar.status === 404) throw new AlbumError('Álbum não encontrado.', 'not-found');
          else if (ar.status === 401 || ar.status === 403) throw new AlbumError('Acesso negado ao álbum.', 'auth');
          else if (ar.status === 429) throw new AlbumError('Muitas requisições. Tente novamente.', 'rate-limit');
          else if (ar.status >= 500) throw new AlbumError(`Servidor de álbum indisponível (HTTP ${ar.status}).`, 'server');
          else if (!ar.ok) throw new AlbumError(`Erro HTTP ${ar.status} no álbum.`, 'server');
          else {
            const ad = await ar.json();
            if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            if (!ad.ok) {
              const code = typeof ad.code === 'string' ? ad.code : '';
              if (code === 'ALBUM_NOT_FOUND') throw new AlbumError('Álbum não encontrado.', 'not-found');
              if (AUTH_ALBUM_CODES.has(code)) throw new AlbumError(ad.error || 'Acesso negado ao álbum.', 'auth');
              console.warn('[player] ok:false com código não reconhecido; fallback bloqueado:', ad);
              throw new AlbumError(ad.error || 'Álbum indisponível.', 'unknown');
            }
            if (!ad.album) throw new AlbumError('Álbum ausente na resposta.', 'integrity');
            if (normalizeTrackId(ad.album.id) !== albumId) throw new AlbumError('ID do álbum incompatível.', 'integrity');
            if (typeof ad.album.title !== 'string' || !ad.album.title.trim()) throw new AlbumError('Álbum sem título.', 'integrity');
            if (!Array.isArray(ad.tracks)) throw new AlbumError('Álbum sem lista de faixas.', 'integrity');
            const ac = normalizeCoverUrl(ad.album.coverUrl);
            const seen = new Set();
            const tracks = [];
            let invalid = 0;
            for (const t of ad.tracks) {
              if (!isValidTrack(t)) { invalid++; continue; }
              const tid = normalizeTrackId(t.id);
              if (seen.has(tid)) { invalid++; continue; }
              const tAlbumId = normalizeTrackId(t.albumId);
              if (tAlbumId !== albumId) { invalid++; continue; }
              seen.add(tid);
              tracks.push({ ...t, coverUrl: ac });
            }
            if (invalid > 0) throw new AlbumError(`Álbum contém ${invalid} faixa(s) inválida(s)/duplicada(s).`, 'integrity');
            if (!tracks.some(t => String(t.id) === trackId)) throw new AlbumError('Faixa ausente no álbum retornado.', 'integrity');
            trackMeta.coverUrl = ac;
            playbackContext = { type: 'album', id: ad.album.id, name: ad.album.title, coverUrl: ac, tracks };
          }
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          if (e.name === 'AlbumError') throw e;
          console.warn('[player] Falha de comunicação ao buscar álbum:', e.message);
          throw new AlbumError(`Falha ao buscar álbum: ${e.message || 'erro de rede'}`, 'network');
        }
      }
    }

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    createdAudio = new Audio();
    createdAudio.preload = 'auto';

    let failAudioReady = null;
    const audioReady = new Promise((resolve, reject) => {
      let done = false;
      let tid = null;
      const cleanup = () => {
        if (done) return false;
        done = true;
        if (tid) clearTimeout(tid);
        createdAudio.removeEventListener('canplay', onCanPlay);
        createdAudio.removeEventListener('error', onError);
        if (signal) signal.removeEventListener('abort', onAbort);
        return true;
      };
      const succeed = () => { if (cleanup()) resolve(); };
      const fail = (error) => { if (cleanup()) reject(error); };
      const onCanPlay = () => succeed();
      const onError = () => fail(new Error('Falha ao carregar áudio.'));
      const onAbort = () => fail(new DOMException('Aborted', 'AbortError'));
      failAudioReady = fail;
      createdAudio.addEventListener('canplay', onCanPlay);
      createdAudio.addEventListener('error', onError);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      tid = setTimeout(() => fail(new Error('Timeout ao carregar áudio.')), AUDIO_PREPARE_TIMEOUT_MS);
    });

    try {
      createdAudio.src = `/api/stream?trackId=${encodeURIComponent(trackId)}&t=${Date.now()}`;
      createdAudio.load();
    } catch (loadErr) {
      if (failAudioReady) { failAudioReady(loadErr); try { await audioReady; } catch {} }
      throw loadErr;
    }

    await audioReady;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return { audio: createdAudio, trackId, trackMeta, playbackContext };
  } catch (e) {
    if (createdAudio) safeDisposeAudio(createdAudio);
    if (trackMeta) e.trackMeta = trackMeta;
    throw e;
  }
}

// ─── FASE 2: COMMIT ───
async function commitTrack(prepared, autoplay, operationId, navigationToken, restoreId, ownerToken) {
  const isCurrentOp = () =>
    operationId === commitRequestId &&
    isPlaybackOwner(operationId, ownerToken) &&
    (navigationToken === null || navigationToken === navigationRequestId);

  if (!isCurrentOp()) {
    if (prepared?.audio) safeDisposeAudio(prepared.audio);
    return { committed: false, playbackStarted: false, reason: 'superseded' };
  }

  const snapshot = {
    audio: currentAudio,
    trackId: currentTrackId,
    trackMeta: currentTrackMeta,
    playbackContext: currentPlaybackContext,
    wasPaused: currentAudio ? currentAudio.paused : true,
    currentTime: currentAudio && Number.isFinite(currentAudio.currentTime) ? currentAudio.currentTime : 0,
    released: false
  };
  registerSnapshot(snapshot);

  let stateSwapped = false;
  try {
    if (snapshot.audio) { try { snapshot.audio.pause(); } catch {} }

    currentAudio = prepared.audio;
    currentTrackId = prepared.trackId;
    currentTrackMeta = prepared.trackMeta;
    currentPlaybackContext = prepared.playbackContext || {
      type: 'single', id: prepared.trackId, name: prepared.trackMeta.title,
      coverUrl: prepared.trackMeta.coverUrl, tracks: [prepared.trackMeta]
    };
    stateSwapped = true;

    try { attachPlaybackListeners(currentAudio); } catch (e) { console.warn(e); }
    try { setBuffering(false); } catch (e) { console.warn(e); }
    try { updatePlayerUI(currentTrackMeta); } catch (e) { console.warn(e); }
    try { renderLyrics(currentTrackMeta); } catch (e) { console.warn(e); } // LYR-01: renderiza a letra da faixa
    try { resetProgressUI(); } catch (e) { console.warn(e); }
    try { renderCurrentCatalog(prepared.trackId); } catch (e) { console.warn(e); }
    // O mini-player aparece no ato quando a reprodução começa fora da aba player
    // (ex.: rádio) — antes ele só era exibido ao trocar de aba.
    if (els.miniPlayer && currentTrackId) {
      const activeTab = document.querySelector('.mobile-tab.active')?.dataset.tab;
      els.miniPlayer.style.display = activeTab && activeTab !== 'player' ? 'flex' : 'none';
    }

    if (!autoplay) {
      releaseAndDisposeSnapshot(snapshot);
      return { committed: true, playbackStarted: false, reason: 'no-autoplay' };
    }

    manualPauseOperationId = 0;
    const playResult = await attemptPlay(currentAudio);

    if (!isCurrentOp()) {
      const opCurrent = operationId === commitRequestId && isPlaybackOwner(operationId, ownerToken);
      const ownsAudio = currentAudio === prepared.audio;
      if (opCurrent && ownsAudio) {
        const invalidated = prepared.audio;
        const rb = await restorePlaybackSnapshot(snapshot, operationId, restoreId, ownerToken);
        safeDisposeAudio(invalidated);
        return { committed: false, playbackStarted: false, reason: rb.restored ? 'nav-invalidated' : 'nav-invalidated-restore-revoked' };
      }
      safeDisposeAudio(prepared.audio);
      releaseAndDisposeSnapshot(snapshot);
      return { committed: false, playbackStarted: false, reason: 'superseded-commit' };
    }

    if (!playResult.started && manualPauseOperationId === operationId) {
      releaseAndDisposeSnapshot(snapshot);
      return { committed: true, playbackStarted: false, reason: 'manual-pause' };
    }

    if (!playResult.started && playResult.reason !== 'not-allowed') {
      const failedAudio = currentAudio;
      const rb = await restorePlaybackSnapshot(snapshot, operationId, restoreId, ownerToken);
      safeDisposeAudio(failedAudio);
      return { committed: false, playbackStarted: false, reason: rb.restored ? playResult.reason : 'rollback-revoked' };
    }

    releaseAndDisposeSnapshot(snapshot);
    return { committed: true, playbackStarted: playResult.started, reason: playResult.reason };
  } catch (err) {
    if (stateSwapped && operationId === commitRequestId && isPlaybackOwner(operationId, ownerToken) && currentAudio === prepared.audio) {
      try {
        const rb = await restorePlaybackSnapshot(snapshot, operationId, restoreId, ownerToken);
        if (!rb.restored) console.warn('[player] Rollback revogado:', rb.reason);
      } catch (restoreErr) {
        console.error('[player] Falha no rollback:', restoreErr);
      } finally {
        safeDisposeAudio(prepared.audio);
      }
    } else {
      try { releaseAndDisposeSnapshot(snapshot); } catch (e) { console.warn(e); }
      safeDisposeAudio(prepared.audio);
    }
    throw err;
  }
}

// ─── ORQUESTRADOR INTERNO ───
async function playTrackInternal(trackId, { contextHint = null, allowAlbumFallback = true, navigationToken = null } = {}) {
  trackId = normalizeTrackId(trackId);
  if (!trackId) return { committed: false, playbackStarted: false, reason: 'invalid-id' };

  const operationId = ++commitRequestId;
  const reqId = ++playbackRequestId;
  const restoreId = ++activeRestoreId;
  const ownerToken = takePlaybackOwnership(operationId);
  const ctrl = createPlaybackRequest();

  let prepared = null;
  try {
    prepared = await prepareTrack(trackId, { contextHint, signal: ctrl.signal, allowAlbumFallback });
  } catch (err) {
    if (err.name === 'AbortError') return { committed: false, playbackStarted: false, reason: 'aborted' };
    if (operationId !== commitRequestId || !isPlaybackOwner(operationId, ownerToken) || reqId !== playbackRequestId) return { committed: false, playbackStarted: false, reason: 'superseded' };

    if (err.name === 'AlbumError') {
      if (NON_FALLBACK_ALBUM_REASONS.has(err.reason)) { showPlayerLoadError(err); showToast(err.message); return { committed: false, playbackStarted: false, reason: 'album-' + err.reason }; }
      showToast(`${err.message} Tocando faixa individual.`);
      try {
        prepared = await prepareTrack(trackId, { contextHint: null, signal: ctrl.signal, allowAlbumFallback: false });
      } catch (retryErr) {
        if (retryErr.name === 'AbortError') return { committed: false, playbackStarted: false, reason: 'aborted' };
        if (operationId !== commitRequestId || !isPlaybackOwner(operationId, ownerToken) || reqId !== playbackRequestId) return { committed: false, playbackStarted: false, reason: 'superseded' };
        console.error('[player] Retry single falhou:', retryErr);
        showPlayerLoadError(retryErr);
        showToast('Não foi possível carregar a faixa.');
        return { committed: false, playbackStarted: false, reason: 'prepare-failed' };
      }
    } else {
      if (operationId !== commitRequestId || !isPlaybackOwner(operationId, ownerToken) || reqId !== playbackRequestId) {
        return { committed: false, playbackStarted: false, reason: 'superseded' };
      }
      console.error('[player] Falha na preparação:', err);
      showPlayerLoadError(err);
      showToast(err.message || 'Não foi possível preparar a faixa.');
      return { committed: false, playbackStarted: false, reason: 'prepare-failed' };
    }
  }

  if (operationId !== commitRequestId || !isPlaybackOwner(operationId, ownerToken) || reqId !== playbackRequestId) {
    if (prepared?.audio) safeDisposeAudio(prepared.audio);
    return { committed: false, playbackStarted: false, reason: 'superseded' };
  }
  if (navigationToken !== null && navigationToken !== navigationRequestId) {
    if (prepared?.audio) safeDisposeAudio(prepared.audio);
    return { committed: false, playbackStarted: false, reason: 'nav-superseded' };
  }

  let result;
  try {
    result = await commitTrack(prepared, true, operationId, navigationToken, restoreId, ownerToken);
  } catch (commitErr) {
    console.error('[player] Commit falhou (tratado):', commitErr);
    return { committed: false, playbackStarted: false, reason: 'commit-failed' };
  }

  if (operationId !== commitRequestId || !isPlaybackOwner(operationId, ownerToken) || reqId !== playbackRequestId) {
    return { committed: false, playbackStarted: false, reason: 'superseded' };
  }
  if (result.committed && currentTrackId === trackId) {
    try { history.replaceState(null, '', `/player.html?id=${encodeURIComponent(trackId)}`); }
    catch (e) { console.warn(e); }
  }
  return result;
}

async function playTrack(trackId, options = {}) {
  try { return await playTrackInternal(trackId, options); }
  catch (err) {
    console.error('[player] Falha inesperada em playTrack:', err);
    return { committed: false, playbackStarted: false, reason: 'unexpected-error' };
  }
}

// ─── CONTROLES PÚBLICOS ───
window.playerPlay = () => requestTogglePlay();

window.tocarMusicaDaLista = async (id, mode = 'user') => {
  id = normalizeTrackId(id);
  if (!id) return false;
  const navId = ++navigationRequestId;
  const inCatalog = selectedCatalogContext?.tracks?.some(t => String(t.id) === id);
  const contextHint = inCatalog ? selectedCatalogContext : null;
  const ctxBeforeKey = contextKey(currentPlaybackContext);
  const result = await playTrack(id, { contextHint, navigationToken: navId });
  if (!shouldAdvanceQueue(result)) return false;
  const ctxAfterKey = contextKey(currentPlaybackContext);
  const contextChanged = ctxBeforeKey !== ctxAfterKey;
  if (mode === 'user' || contextChanged) initShuffleState(currentPlaybackContext, id);
  // O usuário escolheu algo no catálogo: sai do modo rádio.
  if (currentPlaybackContext?.type !== 'radio' && radioIsActive()) {
    setRadioMode(false);
    radioTrackTotal = 0;
    renderRadioTab('idle');
  }
  return true;
};

window.playerNext = async (isAuto = false) => {
  if (!currentPlaybackContext?.tracks || currentPlaybackContext.tracks.length === 0) return;
  if (isAuto && repeatMode === 'one') {
    if (currentAudio) { currentAudio.currentTime = 0; attemptPlay(currentAudio); }
    return;
  }
  if (currentPlaybackContext.tracks.length === 1) {
    if (repeatMode === 'all' || !isAuto) {
      if (currentAudio) { currentAudio.currentTime = 0; attemptPlay(currentAudio); }
    }
    return;
  }

  if (shuffleEnabled) {
    if (!shuffleQueueMatchesContext()) initShuffleState(currentPlaybackContext, currentTrackId);
    if (!isAuto && shuffleHistoryIndex < shuffleHistory.length - 1) {
      const queueVersion = shuffleQueueVersion;
      const ti = shuffleHistoryIndex + 1;
      const tid = shuffleHistory[ti];
      const navId = ++navigationRequestId;
      const result = await playTrack(String(tid), { contextHint: currentPlaybackContext, navigationToken: navId });
      if (navId !== navigationRequestId) return;
      if (shouldAdvanceQueue(result) && shuffleQueueMatchesContext(queueVersion)) shuffleHistoryIndex = ti;
      return;
    }
    if (shuffleHistoryIndex < shuffleHistory.length - 1) {
      shuffleHistory = shuffleHistory.slice(0, shuffleHistoryIndex + 1);
    }
    if (shuffleQueue.length === 0) {
      if (repeatMode === 'all' || !isAuto) {
        shuffleQueue = generateShuffleQueue(currentPlaybackContext.tracks, currentTrackId);
        ++shuffleQueueVersion;
      } else {
        if (currentAudio) currentAudio.pause();
        return;
      }
    }
    const queueVersion = shuffleQueueVersion;
    if (shuffleQueue.length > 0) {
      const ni = shuffleQueue[0];
      const nt = currentPlaybackContext.tracks[ni];
      if (!nt) { shuffleQueue.shift(); ++shuffleQueueVersion; return; }
      const navId = ++navigationRequestId;
      const result = await playTrack(String(nt.id), { contextHint: currentPlaybackContext, navigationToken: navId });
      if (navId !== navigationRequestId) return;
      if (shouldAdvanceQueue(result) && shuffleQueueMatchesContext(queueVersion)) {
        shuffleQueue.shift();
        shuffleHistory.push(String(nt.id));
        shuffleHistoryIndex = shuffleHistory.length - 1;
        if (shuffleHistory.length > MAX_SHUFFLE_HISTORY) { shuffleHistory.shift(); shuffleHistoryIndex--; }
      }
    }
    return;
  }

  const tracks = currentPlaybackContext.tracks;
  const ci = tracks.findIndex(t => String(t.id) === String(currentTrackId));
  if (ci === -1) { if (currentAudio) currentAudio.pause(); return; }
  let ni = ci + 1;
  if (ni >= tracks.length) {
    if (repeatMode === 'all' || !isAuto) ni = 0;
    else { if (currentAudio) currentAudio.pause(); return; }
  }
  const navId = ++navigationRequestId;
  await playTrack(String(tracks[ni].id), { contextHint: currentPlaybackContext, navigationToken: navId });
};

window.playerPrev = async () => {
  if (currentAudio && Number.isFinite(currentAudio.currentTime) && currentAudio.currentTime > 3) {
    currentAudio.currentTime = 0;
    return;
  }
  if (!currentPlaybackContext?.tracks || currentPlaybackContext.tracks.length === 0) return;

  if (shuffleEnabled) {
    if (!shuffleQueueMatchesContext()) initShuffleState(currentPlaybackContext, currentTrackId);
    const queueVersion = shuffleQueueVersion;
    if (shuffleHistoryIndex > 0) {
      const ti = shuffleHistoryIndex - 1;
      const tid = shuffleHistory[ti];
      const navId = ++navigationRequestId;
      const result = await playTrack(String(tid), { contextHint: currentPlaybackContext, navigationToken: navId });
      if (navId !== navigationRequestId) return;
      if (shouldAdvanceQueue(result) && shuffleQueueMatchesContext(queueVersion)) shuffleHistoryIndex = ti;
    }
    return;
  }

  const tracks = currentPlaybackContext.tracks;
  const ci = tracks.findIndex(t => String(t.id) === String(currentTrackId));
  if (ci === -1) return;
  const pi = (ci - 1 + tracks.length) % tracks.length;
  const navId = ++navigationRequestId;
  await playTrack(String(tracks[pi].id), { contextHint: currentPlaybackContext, navigationToken: navId });
};

// ─── SHUFFLE / REPEAT ───
window.toggleShuffle = () => {
  shuffleEnabled = !shuffleEnabled;
  if (shuffleEnabled && currentPlaybackContext) initShuffleState(currentPlaybackContext, currentTrackId);
  else { shuffleQueue = []; shuffleHistory = []; shuffleHistoryIndex = -1; shuffleQueueContextKey = null; ++shuffleQueueVersion; }
  syncShuffleRepeatButtons();
  showToast(shuffleEnabled ? 'Aleatório ativado' : 'Aleatório desativado');
};
window.toggleRepeat = () => {
  if (repeatMode === 'off') repeatMode = 'all';
  else if (repeatMode === 'all') repeatMode = 'one';
  else repeatMode = 'off';
  syncShuffleRepeatButtons();
  showToast(`Repetição: ${repeatMode === 'off' ? 'Desligada' : repeatMode === 'all' ? 'Álbum' : 'Música'}`);
};

function syncShuffleRepeatButtons() {
  const sh = els.shuffleBtn || document.getElementById('shuffleBtn');
  const rp = els.repeatBtn || document.getElementById('repeatBtn');
  if (sh) { sh.style.color = shuffleEnabled ? 'var(--green)' : 'var(--text-dim)'; sh.setAttribute('aria-pressed', shuffleEnabled ? 'true' : 'false'); }
  if (rp) { rp.style.color = repeatMode !== 'off' ? 'var(--green)' : 'var(--text-dim)'; rp.setAttribute('aria-pressed', repeatMode !== 'off' ? 'true' : 'false'); }
  syncRadioControls();
}

// ─── RÁDIO (aba dedicada) ───
// A rádio é um modo sobre o motor do player: o contexto de reprodução
// passa a ser a discografia inteira com shuffle ligado e repeat 'all' —
// a fila embaralhada recomeça sozinha e nunca para. Os controles da aba
// espelham os da aba player (mesmo áudio, mesmos next/prev).
const RADIO_ACTIVE_KEY = 'radio_active';
let radioActive = false;
let radioPlanCache = null; // 'premium' | 'free' | null
let radioTrackTotal = 0;
let radioStarting = false;

function radioIsActive() {
  if (radioActive) return true;
  try { return sessionStorage.getItem(RADIO_ACTIVE_KEY) === 'true'; } catch { return false; }
}
function setRadioMode(on) {
  radioActive = Boolean(on);
  try {
    if (on) sessionStorage.setItem(RADIO_ACTIVE_KEY, 'true');
    else sessionStorage.removeItem(RADIO_ACTIVE_KEY);
  } catch {}
}
function fetchRadioPlan() {
  if (radioPlanCache) return Promise.resolve(radioPlanCache);
  return fetch('/api/auth?action=me', { credentials: 'include' })
    .then(r => r.json())
    .then(j => {
      const p = String(j?.plan || '').trim().toLowerCase();
      radioPlanCache = (j?.ok && (p === 'premium' || p === 'anual')) ? 'premium' : 'free';
      return radioPlanCache;
    })
    .catch(() => null);
}
async function buildRadioTracks() {
  const ctrl = createCatalogRequest();
  const res = await fetch('/api/public', { signal: ctrl.signal });
  if (!res.ok) throw new Error('Não foi possível carregar a discografia.');
  const data = await res.json();
  if (!data?.ok || !Array.isArray(data.albums)) throw new Error('Discografia indisponível.');
  const map = new Map();
  // A API não projeta capa por faixa (só por álbum), então cada faixa recebe
  // a capa do SEU álbum de origem — o mesmo padrão usado nas playlists.
  data.albums.forEach(al => (Array.isArray(al?.tracks) ? al.tracks : []).forEach(t => {
    const id = normalizeTrackId(t?.id);
    if (id && !map.has(id)) map.set(id, { ...t, coverUrl: normalizeCoverUrl(al.coverUrl, '') });
  }));
  return Array.from(map.values());
}
function syncRadioControls() {
  const sh = document.getElementById('radioShuffleBtn');
  const rp = document.getElementById('radioRepeatBtn');
  if (sh) { sh.style.color = shuffleEnabled ? 'var(--green)' : 'var(--text-dim)'; sh.setAttribute('aria-pressed', shuffleEnabled ? 'true' : 'false'); }
  if (rp) { rp.style.color = repeatMode !== 'off' ? 'var(--green)' : 'var(--text-dim)'; rp.setAttribute('aria-pressed', repeatMode !== 'off' ? 'true' : 'false'); }
}
function renderRadioTab(state) {
  const section = document.getElementById('tab-radio');
  const actions = document.getElementById('radioTabActions');
  const info = document.getElementById('radioQueueInfo');
  if (!section || !actions) return;
  if (!actions.dataset.bound) {
    actions.dataset.bound = '1';
    actions.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.id === 'radioStartBtn' || btn.id === 'radioRestartBtn') startRadio();
      else if (btn.id === 'radioStopBtn') stopRadio();
    });
  }
  section.classList.toggle('is-radio-idle', state ? state !== 'active' && state !== 'loading' : !radioIsActive());
  if (state === 'premium') {
    actions.innerHTML = '<p class="radio-premium-msg">A Rádio Joseph Matthos é exclusiva para assinantes Premium.<br><a href="/#planos">Ver planos</a></p>';
    if (info) info.textContent = '';
    return;
  }
  if (state === 'loading') {
    actions.innerHTML = '<button class="radio-tab-btn" type="button" disabled>Montando a rádio…</button>';
    if (info) info.textContent = 'Embaralhando toda a discografia…';
    return;
  }
  if (state ? state === 'active' : radioIsActive()) {
    actions.innerHTML =
      '<button class="radio-tab-btn" type="button" id="radioRestartBtn"><span aria-hidden="true">↻</span> Reiniciar</button>' +
      '<button class="radio-tab-btn radio-tab-btn--danger" type="button" id="radioStopBtn"><span aria-hidden="true">⏹</span> Encerrar rádio</button>';
    if (info) info.textContent = radioTrackTotal
      ? `Rádio ativa — ${radioTrackTotal} faixas na fila. Ao terminar, recomeça do início, sem parar.`
      : 'Rádio ativa — a fila embaralhada continua até você encerrar.';
  } else {
    actions.innerHTML = '<button class="radio-tab-btn radio-tab-btn--start" type="button" id="radioStartBtn"><span aria-hidden="true">▶</span> Iniciar rádio</button>';
    if (info) info.textContent = 'A rádio toca toda a discografia embaralhada e recomeça sem parar.';
  }
  syncRadioControls();
}
async function startRadio() {
  if (radioStarting) return;
  radioStarting = true;
  try {
    renderRadioTab('loading');
    const plan = await fetchRadioPlan();
    if (plan === 'free') { setRadioMode(false); renderRadioTab('premium'); return; }
    if (plan !== 'premium') { renderRadioTab('idle'); return; } // /me falhou: permite tentar de novo
    const tracks = await buildRadioTracks();
    if (!tracks.length) { showToast('Nenhuma faixa publicada disponível.'); renderRadioTab('idle'); return; }
    radioTrackTotal = tracks.length;
    const radioContext = { type: 'radio', id: 'radio-jm', name: 'Rádio Joseph Matthos', tracks };
    const first = tracks[Math.floor(Math.random() * tracks.length)];
    const navId = ++navigationRequestId;
    setRadioMode(true);
    const result = await playTrack(String(first.id), { contextHint: radioContext, navigationToken: navId });
    if (!result.committed) { setRadioMode(false); radioTrackTotal = 0; renderRadioTab('idle'); return; }
    shuffleEnabled = true;
    repeatMode = 'all';
    initShuffleState(radioContext, currentTrackId);
    syncShuffleRepeatButtons();
    renderRadioTab('active');
    showToast('📻 Rádio iniciada — toda a discografia, sem parar.');
  } catch (err) {
    if (err?.name === 'AbortError') { renderRadioTab('idle'); return; }
    console.error('[radio] Falha ao iniciar:', err);
    showToast(err.message || 'Não foi possível iniciar a rádio.');
    renderRadioTab('idle');
  } finally {
    radioStarting = false;
  }
}
function stopRadio() {
  setRadioMode(false);
  radioTrackTotal = 0;
  if (currentAudio) { try { currentAudio.pause(); } catch {} }
  renderRadioTab('idle');
  showToast('Rádio encerrada.');
}


// ═════════════════════════════════════════════════════════════
// CHECKOUT DENTRO DO PLAYER — Alugar e Assinar
// ------------------------------------------------------------
// Antes estes botões apenas redirecionavam para o index
// ('/?rent=...' e '/#planos'); agora abrem os modais aqui mesmo.
// O checkout usa a mesma API do site: POST /api/payments
// (?type=rental | ?type=subscription). Se o usuário não estiver
// logado, aí sim redirecionamos ao index para o login
// ('/?rent=<id>' ou '/#planos' — ambos tratados pelo site.js).
// ═════════════════════════════════════════════════════════════

let _playerCatalog = null;
let _playerCatalogAt = 0;
let _rentState = { kind: 'track', planId: null, track: null, plans: { track: [], album: [] }, inFlight: false };
let _subInFlight = false;

async function getPlayerCatalog() {
  const now = Date.now();
  if (_playerCatalog && now - _playerCatalogAt < 60000) return _playerCatalog;
  const res = await fetch('/api/public');
  if (!res.ok) throw new Error('Falha ao carregar catálogo.');
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Catálogo indisponível.');
  _playerCatalog = data;
  _playerCatalogAt = now;
  return data;
}

async function getPlayerUser() {
  try {
    const res = await fetch('/api/auth?action=me', { credentials: 'include', cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.ok && data.user ? data.user : null;
  } catch { return null; }
}

function openPlayerModalOverlay(el) {
  if (!el) return;
  el.style.zIndex = '900';
  el.classList.add('open');
  el.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
}
function closePlayerModalOverlay(el) {
  if (!el) return;
  el.classList.remove('open');
  el.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
}
function closeAllPlayerModals() {
  closePlayerModalOverlay(document.getElementById('rentModalPlayer'));
  closePlayerModalOverlay(document.getElementById('plansModalPlayer'));
}

function formatBRL(value) {
  const v = Number(value);
  if (!Number.isFinite(v)) return 'R$ 0,00';
  try { return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  catch { return `R$ ${v.toFixed(2).replace('.', ',')}`; }
}

function planKindFromName(name, planId) {
  const n = String(name || '').toLowerCase();
  if (n.includes('anual') || n.includes('annual') || n.includes('ano')) return 'anual';
  if (n.includes('mensal') || n.includes('monthly') || n.includes('mês') || n.includes('mes') || n.includes('premium') || n.includes('pro')) return 'premium';
  return planId === 'premium' || planId === 'anual' ? planId : null;
}

// M-1 (auditoria 03/12/2026): replica a idempotência do site.js — uma chave
// por tentativa (fingerprint usuário+item+plano, TTL 15 min em sessionStorage)
// evita criar um SEGUNDO pedido PENDING quando o fetch falha e o usuário
// reenvia o clique.
function getCheckoutAttemptKeyPlayer(scope, fingerprint) {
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

function clearCheckoutAttemptKeyPlayer(scope, fingerprint) {
  try { sessionStorage.removeItem(`jm:checkout:${scope}:${fingerprint}`); } catch {}
}

function buildPriceMapFromCatalog(catalog) {
  const priceById = {};
  const plans = Array.isArray(catalog?.plans) ? catalog.plans : [];
  for (const p of plans) {
    if (!p || !p.id) continue;
    priceById[p.id] = {
      ...p,
      kind: planKindFromName(p.name, p.id),
      priceCents: Number(p.priceCents) || 0,
      available: p.available !== false && (Number(p.priceCents) || 0) > 0
    };
  }
  return priceById;
}

// ── MODAL DE PLANOS (botão "Assinar" do header) ──
async function openPlansModalPlayer() {
  const overlay = document.getElementById('plansModalPlayer');
  const grid = document.getElementById('plansGridPlayer');
  const note = document.getElementById('plansModalPlayerNote');
  if (!overlay || !grid) {
    // Fallback raro: markup ausente → comportamento antigo (site trata #planos).
    try { window.location.href = '/#planos'; } catch {}
    return;
  }
  openPlayerModalOverlay(overlay);
  grid.innerHTML = '<p style="text-align:center;color:var(--text-dim);padding:2rem;">Carregando planos…</p>';
  if (note) note.style.display = 'none';
  let user = null;
  let catalog = null;
  try {
    [user, catalog] = await Promise.all([getPlayerUser(), getPlayerCatalog()]);
  } catch (err) {
    if (overlay.classList.contains('open')) {
      grid.innerHTML = `<p style="text-align:center;color:var(--danger);padding:1.5rem;">${esc(err.message || 'Erro ao carregar planos.')}</p>`;
    }
    return;
  }
  if (!overlay.classList.contains('open')) return; // usuário fechou enquanto carregava
  if (note) note.style.display = user ? 'none' : 'block';
  const priceById = buildPriceMapFromCatalog(catalog);
  const cardDefs = (catalog.content && catalog.content.planos && Array.isArray(catalog.content.planos.plans))
    ? catalog.content.planos.plans
    : [];
  renderPlansGridPlayer(grid, cardDefs, priceById, user);
}

function renderPlansGridPlayer(grid, cardDefs, priceById, user) {
  const userPlan = (user && user.plan) || 'free';
  const userIsPremium = ['premium', 'anual'].includes(userPlan);
  if (!cardDefs.length) {
    const entries = Object.entries(priceById);
    if (!entries.length) {
      grid.innerHTML = '<p style="text-align:center;color:var(--text-dim);padding:1.5rem;">Planos temporariamente indisponíveis.</p>';
      return;
    }
    cardDefs = entries.map(([id, p]) => ({
      id,
      name: p.name || (p.kind === 'anual' ? 'Premium Anual' : 'Premium Mensal'),
      desc: 'Acesso ilimitado a toda a discografia.',
      features: [],
      featured: false
    }));
  }
  grid.innerHTML = cardDefs.map((def) => {
    if (!def || !def.id) return '';
    let info = priceById[def.id];
    if (!info && (def.id === 'premium' || def.id === 'anual')) {
      const foundId = Object.keys(priceById).find((id) => priceById[id].kind === def.id);
      if (foundId) info = priceById[foundId];
    }
    info = info || {};
    const planKind = info.kind || (def.id === 'premium' || def.id === 'anual' ? def.id : null);
    // M-6 (auditoria 03/12/2026): a API devolve intervalUnit — o campo
    // "interval" não existe; sem isso, planos com nome neutro ficavam sem
    // sufixo "/mês"/"/ano".
    const intervalUnit = info.intervalUnit || info.interval;
    const kindFromInterval = intervalUnit === 'month' ? 'premium' : intervalUnit === 'year' ? 'anual' : null;
    const planKindResolved = planKind || kindFromInterval;
    const isPaid = planKindResolved === 'premium' || planKindResolved === 'anual' || def.id === 'premium' || def.id === 'anual';
    const cents = Number(info.priceCents) || 0;
    const available = info.id ? (info.available !== false && cents > 0) : !isPaid;
    const priceText = cents > 0 ? formatBRL(cents / 100) : 'R$ 0';
    const suffix = planKindResolved === 'premium' || intervalUnit === 'month' ? '/mês' : planKindResolved === 'anual' || intervalUnit === 'year' ? '/ano' : '';
    const isCurrent = !!user && (userPlan === def.id || (!!planKind && userPlan === planKind));
    const features = Array.isArray(def.features) ? def.features : [];
    let cta = def.cta || (isPaid ? 'Assinar' : 'Começar grátis');
    let disabled = !!def.disabled || !available;
    let mode = isPaid ? 'subscribe' : 'free';
    let pid = def.id;
    if (isCurrent) { cta = 'Plano atual'; disabled = true; mode = 'none'; pid = ''; }
    else if (userIsPremium && isPaid) { cta = 'Mudar para este plano'; }
    else if (isPaid && !available) { cta = 'Pagamento indisponível'; }
    const btnCls = def.featured ? 'btn btn-primary btn-block' : 'btn btn-outline btn-block';
    const btn = disabled
      ? `<button class="${btnCls}" type="button" disabled style="opacity:0.6;cursor:default;">${esc(cta)}</button>`
      : `<button class="${btnCls}" type="button" data-player-plan="${esc(pid)}" data-player-plan-mode="${mode}">${esc(cta)}</button>`;
    return `<div class="plan-card ${def.featured ? 'featured' : ''} ${isCurrent ? 'is-current' : ''}">
      ${def.badge ? `<div class="plan-badge">${esc(def.badge)}</div>` : ''}
      <div class="plan-name">${esc(def.name)}</div>
      <div class="plan-price">${esc(priceText)}<small>${esc(suffix)}</small></div>
      <p class="plan-desc">${esc(def.desc || '')}</p>
      ${features.length ? `<ul class="plan-features">${features.map((f) => `<li class="${f && f.ok === false ? 'no' : ''}">${esc(f && f.text ? f.text : f)}</li>`).join('')}</ul>` : ''}
      ${btn}
    </div>`;
  }).join('');
  grid.querySelectorAll('[data-player-plan]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.playerPlanMode;
      const pid = btn.dataset.playerPlan;
      if (mode === 'free') {
        // Cadastro/login acontecem no site; lá mesmo o modal de planos abre.
        showToast('Crie sua conta no site — abrindo…');
        try { window.location.href = '/#planos'; } catch {}
        return;
      }
      subscribeFromPlayer(pid);
    });
  });
}

async function subscribeFromPlayer(planId) {
  if (_subInFlight) return;
  const user = await getPlayerUser();
  if (!user) {
    showToast('Entre na sua conta para assinar.');
    try { window.location.href = '/#planos'; } catch {}
    return;
  }
  let backendPlanId = planId;
  let planInfo = null;
  try {
    const catalog = await getPlayerCatalog();
    const plans = Array.isArray(catalog.plans) ? catalog.plans : [];
    planInfo = plans.find((p) => p && p.id === planId) || null;
    if (!planInfo && (planId === 'premium' || planId === 'anual')) {
      const found = plans.find((p) => p && planKindFromName(p.name, p.id) === planId);
      if (found) { backendPlanId = found.id; planInfo = found; }
    }
  } catch {}
  if (planInfo && planInfo.available === false) { showToast('Pagamento indisponível para este plano.'); return; }
  const planKind = planInfo ? planKindFromName(planInfo.name, planInfo.id) : (planId === 'premium' || planId === 'anual' ? planId : null);
  if (user.plan === backendPlanId || (planKind && user.plan === planKind)) { showToast('Você já tem uma assinatura ativa.'); return; }
  // M-1: chave de idempotência por tentativa (usuário+plano).
  const subFingerprint = `${user.id || user.email || 'user'}:${backendPlanId}`;
  const idempotencyKey = getCheckoutAttemptKeyPlayer('subscription', subFingerprint);
  _subInFlight = true;
  try {
    showToast('Abrindo checkout seguro…');
    const res = await fetch('/api/payments?type=subscription', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: backendPlanId, idempotencyKey })
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) {
      showToast('Sua sessão expirou — entre na conta para assinar.');
      try { window.location.href = '/#planos'; } catch {}
      return;
    }
    if (res.status === 409) { showToast((data && data.error) || 'Você já tem uma assinatura ativa.'); return; }
    if (!res.ok || !data || !data.ok || !data.checkoutUrl) {
      if (!['CHECKOUT_IN_PROGRESS', 'IDEMPOTENCY_CONFLICT'].includes(data && data.code)) {
        clearCheckoutAttemptKeyPlayer('subscription', subFingerprint);
      }
      showToast((data && data.error) || 'Pagamento indisponível.');
      return;
    }
    window.location.assign(data.checkoutUrl);
  } catch (err) {
    console.error('[player] subscribe:', err);
    // Mantém a chave em falha de rede: a próxima tentativa pode recuperar
    // o checkout caso o servidor tenha concluído a criação.
    showToast('Gateway de pagamento indisponível.');
  } finally {
    _subInFlight = false;
  }
}

// Botão "Assinar" do header (player.html chama via onclick).
window.abrirModalAssinatura = () => {
  try { openPlansModalPlayer(); }
  catch (e) {
    console.warn('[player] Falha ao abrir planos:', e);
    try { window.location.href = '/#planos'; } catch {}
  }
};

// ── MODAL DE ALUGUEL (menu ⋮ → "Alugar Faixa") ──
async function openRentModalForTrack(trackOrId) {
  const trackId = normalizeTrackId(typeof trackOrId === 'object' && trackOrId !== null ? trackOrId.id : trackOrId);
  if (!trackId) { showToast('Selecione uma faixa para alugar.'); return; }
  const overlay = document.getElementById('rentModalPlayer');
  if (!overlay) {
    // Fallback raro: markup ausente → deep-link tratado pelo site.js.
    try { window.location.href = `/?rent=${encodeURIComponent(trackId)}`; } catch {}
    return;
  }
  openPlayerModalOverlay(overlay);
  const errEl = document.getElementById('rentErrorPlayer');
  if (errEl) errEl.textContent = '';
  const optionsEl = document.getElementById('rentOptionsPlayer');
  if (optionsEl) optionsEl.innerHTML = '<p style="text-align:center;color:var(--text-dim);padding:1rem;">Carregando opções de aluguel…</p>';
  _rentState = { kind: 'track', planId: null, track: null, plans: { track: [], album: [] }, inFlight: false };
  let meta = null;
  try {
    const res = await fetch(`/api/public?track=${encodeURIComponent(trackId)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Não foi possível carregar a faixa.');
    meta = await res.json();
    if (!meta || !meta.ok || !meta.id) throw new Error((meta && meta.error) || 'Faixa indisponível.');
  } catch (err) {
    if (overlay.classList.contains('open')) { if (errEl) errEl.textContent = err.message || 'Erro ao carregar a faixa.'; if (optionsEl) optionsEl.innerHTML = ''; }
    return;
  }
  if (!overlay.classList.contains('open')) return; // usuário fechou enquanto carregava
  const user = await getPlayerUser();
  if (user && ['premium', 'anual'].includes(user.plan)) {
    closePlayerModalOverlay(overlay);
    showToast('Você já é Premium — ouça sem alugar.');
    return;
  }
  _rentState.track = {
    id: meta.id,
    albumId: meta.albumId || null,
    trackNumber: Number(meta.trackNumber) || 0,
    title: meta.title || 'Faixa sem título',
    albumTitle: meta.albumTitle || '',
    coverUrl: normalizeCoverUrl(meta.coverUrl, '')
  };
  let rentalPlans = [];
  try {
    const catalog = await getPlayerCatalog();
    rentalPlans = Array.isArray(catalog.rentalPlans) ? catalog.rentalPlans : [];
  } catch (err) { console.warn('[player] Catálogo de aluguéis indisponível:', err); }
  _rentState.plans.track = rentalPlans.filter((p) => p && p.trackId === _rentState.track.id && p.available !== false && Number(p.price) > 0);
  _rentState.plans.album = rentalPlans.filter((p) => p && p.albumId && p.albumId === _rentState.track.albumId && p.available !== false && Number(p.price) > 0);
  renderRentModalPlayer();
}

function renderRentModalPlayer() {
  const t = _rentState.track;
  if (!t) return;
  const hasTrack = _rentState.plans.track.length > 0;
  const hasAlbum = _rentState.plans.album.length > 0;
  const titleEl = document.getElementById('rentModalPlayerTitle');
  if (titleEl) titleEl.innerHTML = `Alugar <span style="color:var(--accent);">${_rentState.kind === 'track' ? 'faixa' : 'álbum'}</span>`;
  const tabsEl = document.getElementById('rentTabsPlayer');
  if (tabsEl) {
    tabsEl.style.display = hasTrack && hasAlbum ? 'flex' : 'none';
    tabsEl.querySelectorAll('.rent-tab').forEach((tab) => {
      const kind = tab.dataset.rentKind;
      const active = kind === _rentState.kind;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.disabled = (kind === 'track' && !hasTrack) || (kind === 'album' && !hasAlbum);
    });
  }
  const coverEl = document.getElementById('rentTrackCoverPlayer');
  if (coverEl) {
    coverEl.style.backgroundImage = t.coverUrl ? `url('${t.coverUrl}')` : '';
    coverEl.textContent = t.coverUrl ? '' : '♪';
  }
  const titleText = document.getElementById('rentTrackTitlePlayer');
  if (titleText) titleText.textContent = _rentState.kind === 'track' ? t.title : (t.albumTitle || 'Álbum');
  const albumText = document.getElementById('rentTrackAlbumPlayer');
  if (albumText) albumText.textContent = _rentState.kind === 'track' ? (t.albumTitle || 'Joseph Matthos') : 'Acesso a todas as faixas do álbum';
  const optionsEl = document.getElementById('rentOptionsPlayer');
  const errEl = document.getElementById('rentErrorPlayer');
  if (!optionsEl) return;
  const plans = _rentState.kind === 'track' ? _rentState.plans.track : _rentState.plans.album;
  if (!plans.length) {
    _rentState.planId = null;
    optionsEl.innerHTML = '<p style="color:#f0a100;text-align:center;padding:1rem;">Aluguel temporariamente indisponível.</p>';
    return;
  }
  if (errEl) errEl.textContent = '';
  if (!_rentState.planId || !plans.find((p) => p.id === _rentState.planId)) {
    const popular = plans.find((p) => p.popular) || plans.find((p) => p.days === 3) || plans[0];
    _rentState.planId = popular ? popular.id : null;
  }
  optionsEl.innerHTML = plans.map((p) => {
    const selected = p.id === _rentState.planId;
    const days = Number(p.days) || 0;
    const hours = Number(p.hours) || 0;
    let durTxt = '';
    if (days > 0) durTxt += `${days} dia${days > 1 ? 's' : ''}`;
    if (hours > 0) durTxt += `${days > 0 ? ' e ' : ''}${hours}h`;
    if (!durTxt) durTxt = '24h';
    return `<label class="rent-option ${selected ? 'selected' : ''}" data-plan="${esc(p.id)}"><input type="radio" name="rent-plan-player" value="${esc(p.id)}" ${selected ? 'checked' : ''}><span><span class="rent-option-label">${esc(p.label)}</span><span style="display:block;font-size:0.75rem;color:var(--text-dim);">Acesso por ${esc(durTxt)}</span></span><span class="rent-option-price">${esc(formatBRL(p.price))}</span></label>`;
  }).join('');
  optionsEl.querySelectorAll('input[name="rent-plan-player"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      _rentState.planId = radio.value;
      optionsEl.querySelectorAll('.rent-option').forEach((opt) => opt.classList.toggle('selected', opt.dataset.plan === radio.value));
    });
  });
}

async function confirmRentFromPlayer() {
  if (_rentState.inFlight) return;
  const errEl = document.getElementById('rentErrorPlayer');
  const t = _rentState.track;
  if (!t) return;
  const user = await getPlayerUser();
  if (!user) {
    closeAllPlayerModals();
    showToast('Entre na sua conta para alugar.');
    try { window.location.href = `/?rent=${encodeURIComponent(t.id)}`; } catch {}
    return;
  }
  if (!_rentState.planId) { if (errEl) errEl.textContent = 'Escolha um período.'; return; }
  const kind = _rentState.kind;
  const plans = kind === 'track' ? _rentState.plans.track : _rentState.plans.album;
  const selected = plans.find((p) => p.id === _rentState.planId);
  if (!selected) { if (errEl) errEl.textContent = 'Escolha um período.'; return; }
  // M-1: chave de idempotência por tentativa (usuário+item+plano).
  const rentFingerprint = `${user.id || user.email || 'user'}:${t.albumId || 'no-album'}:${kind}:${t.trackNumber ?? 'album'}:${selected.id}`;
  const idempotencyKey = getCheckoutAttemptKeyPlayer('rental', rentFingerprint);
  _rentState.inFlight = true;
  const btn = document.getElementById('rentConfirmBtnPlayer');
  if (btn) { btn.disabled = true; btn.textContent = 'Abrindo checkout…'; }
  try {
    const res = await fetch('/api/payments?type=rental', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        albumId: t.albumId,
        trackIndex: kind === 'track' ? t.trackNumber : null,
        planId: selected.id,
        kind,
        idempotencyKey
      })
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) {
      closeAllPlayerModals();
      showToast('Entre na sua conta para alugar.');
      try { window.location.href = `/?rent=${encodeURIComponent(t.id)}`; } catch {}
      return;
    }
    if (!res.ok || !data || !data.ok || !data.checkoutUrl) {
      if (!['CHECKOUT_IN_PROGRESS', 'IDEMPOTENCY_CONFLICT'].includes(data && data.code)) {
        clearCheckoutAttemptKeyPlayer('rental', rentFingerprint);
      }
      if (errEl) errEl.textContent = (data && data.error) || 'Não foi possível iniciar o pagamento.';
      return;
    }
    window.location.assign(data.checkoutUrl);
  } catch (err) {
    console.error('[player] rent:', err);
    if (errEl) errEl.textContent = 'Gateway de pagamento indisponível.';
  } finally {
    _rentState.inFlight = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Continuar para pagamento'; }
  }
}

function bindPlayerCheckoutModals() {
  document.querySelectorAll('#plansModalPlayer [data-player-modal-close]').forEach((el) => {
    el.addEventListener('click', () => closePlayerModalOverlay(document.getElementById('plansModalPlayer')));
  });
  document.querySelectorAll('#rentModalPlayer [data-player-modal-close]').forEach((el) => {
    el.addEventListener('click', () => closePlayerModalOverlay(document.getElementById('rentModalPlayer')));
  });
  const plansOverlay = document.getElementById('plansModalPlayer');
  plansOverlay?.addEventListener('click', (e) => { if (e.target === plansOverlay) closePlayerModalOverlay(plansOverlay); });
  const rentOverlay = document.getElementById('rentModalPlayer');
  rentOverlay?.addEventListener('click', (e) => { if (e.target === rentOverlay) closePlayerModalOverlay(rentOverlay); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAllPlayerModals(); });
  document.getElementById('rentConfirmBtnPlayer')?.addEventListener('click', () => { confirmRentFromPlayer(); });
  document.getElementById('rentTabsPlayer')?.querySelectorAll('.rent-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      if (tab.disabled) return;
      _rentState.kind = tab.dataset.rentKind === 'album' ? 'album' : 'track';
      _rentState.planId = null;
      renderRentModalPlayer();
    });
  });
}
bindPlayerCheckoutModals();

// ─── ABRIR ÁLBUM ───
window.abrirAlbum = async (albumId) => {
  albumId = normalizeTrackId(albumId);
  if (!albumId) return;
  const ctrl = createCatalogRequest();
  const reqId = ++catalogRequestId;
  switchTab('music');
  setCatalogLoading(true);
  try {
    const res = await fetch(`/api/public?album=${encodeURIComponent(albumId)}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error('Falha de rede');
    const data = await res.json();
    if (reqId !== catalogRequestId) return;
    if (!data.ok || !data.album) throw new Error(data.error || 'Álbum não encontrado.');
    if (normalizeTrackId(data.album.id) !== albumId) throw new Error('ID do álbum incompatível.');
    if (typeof data.album.title !== 'string' || !data.album.title.trim()) throw new Error('Álbum sem título.');
    if (!Array.isArray(data.tracks)) throw new Error('Resposta sem lista de faixas válida.');
    const ac = normalizeCoverUrl(data.album.coverUrl);
    const seen = new Set();
    const tracks = [];
    let invalid = 0;
    for (const t of data.tracks) {
      if (!isValidTrack(t)) { invalid++; continue; }
      const tid = normalizeTrackId(t.id);
      if (seen.has(tid)) { invalid++; continue; }
      const tAlbumId = normalizeTrackId(t.albumId);
      if (tAlbumId !== albumId) { invalid++; continue; }
      seen.add(tid);
      tracks.push({ ...t, coverUrl: ac });
    }
    if (invalid > 0) throw new Error(`Álbum com ${invalid} faixa(s) inválida(s). Contate o suporte.`);
    selectedCatalogContext = { type: 'album', id: data.album.id, name: data.album.title, coverUrl: ac, tracks };
    const header = document.getElementById('albumTracklistHeader');
    if (header) {
      header.style.display = 'flex';
      header.querySelector('.btn-edit-cover')?.remove();
      const sub = header.querySelector('.btn-subscribe-header');
      if (sub) sub.style.display = 'block';
    }
    if (els.albumHeaderCover) els.albumHeaderCover.style.backgroundImage = `url('${ac}')`;
    if (els.albumHeaderTitle) els.albumHeaderTitle.textContent = data.album.title;
    if (els.albumHeaderArtist) els.albumHeaderArtist.textContent = data.album.artist || 'Joseph Matthos';
    if (els.albumHeaderCount) els.albumHeaderCount.textContent = `${tracks.length} faixas`;
    if (tracks.length === 0) {
      if (els.musicList) els.musicList.innerHTML = '<p style="text-align:center;color:#aaa;padding:1rem;">Álbum sem faixas cadastradas.</p>';
      return;
    }
    renderPlayerTrackList(selectedCatalogContext, currentTrackId);
  } catch (e) {
    if (e.name === 'AbortError' || reqId !== catalogRequestId) return;
    console.warn('[player] Falha ao abrir álbum:', e.message);
    showToast(e.message || 'Falha ao abrir álbum.');
  } finally {
    if (reqId === catalogRequestId) setCatalogLoading(false);
  }
};

// ─── ABRIR PLAYLIST ───
window.abrirPlaylist = async (playlistId) => {
  const pl = getPlaylists(); const playlist = pl.find(p => p.id === playlistId);
  if (!playlist) return;
  if (playlist.tracks.length === 0) { showToast('Playlist vazia.'); return; }
  const ctrl = createCatalogRequest();
  const reqId = ++catalogRequestId;
  switchTab('music');
  setCatalogLoading(true);
  try {
    const covers = new Map();
    try {
      const cr = await fetch('/api/public', { signal: ctrl.signal });
      if (cr.ok) {
        const cd = await cr.json();
        if (cd.ok && Array.isArray(cd.albums)) cd.albums.forEach(a => {
          const aid = normalizeTrackId(a.id); if (aid) covers.set(aid, normalizeCoverUrl(a.coverUrl));
        });
      }
    } catch (e) { if (e.name === 'AbortError') return; }
    if (reqId !== catalogRequestId) return;
    const failures = [];
    const fetchTrack = async (id, signal) => {
      try {
        const r = await fetch(`/api/public?track=${encodeURIComponent(id)}`, { signal });
        if (r.status === 404) { failures.push({ id, reason: 'not-found' }); return null; }
        if (!r.ok) { failures.push({ id, reason: `http-${r.status}` }); return null; }
        const d = await r.json();
        if (!d.ok || normalizeTrackId(d.id) !== normalizeTrackId(id)) { failures.push({ id, reason: 'invalid-data' }); return null; }
        let c = DEFAULT_COVER;
        if (d.albumId) { const aid = normalizeTrackId(d.albumId); if (aid && covers.has(aid)) c = covers.get(aid); }
        return { id: d.id, title: d.title, artist: d.artist || 'Joseph Matthos', albumTitle: d.albumTitle, durationSeconds: d.durationSeconds, coverUrl: c };
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        failures.push({ id, reason: 'network' });
        return null;
      }
    };
    const res = await fetchInBatches(playlist.tracks, ctrl.signal, fetchTrack);
    if (reqId !== catalogRequestId) return;
    const seen = new Set(); const valid = [];
    for (const t of res) {
      if (!isValidTrack(t)) continue;
      const tid = normalizeTrackId(t.id);
      if (seen.has(tid)) continue;
      seen.add(tid); valid.push(t);
    }
    if (valid.length === 0) { showToast('Não foi possível carregar as faixas.'); return; }
    if (failures.length > 0) {
      console.warn('[player] Faixas indisponíveis na playlist:', failures);
      showToast(`${failures.length} faixa(s) indisponível(is).`);
    }
    selectedCatalogContext = { type: 'playlist', id: playlist.id, name: playlist.name, coverUrl: playlist.coverUrl || DEFAULT_COVER, tracks: valid };
    const header = document.getElementById('albumTracklistHeader');
    if (header) {
      header.style.display = 'flex';
      const playlistCover = normalizeCoverUrl(playlist.coverUrl, '');
      if (els.albumHeaderCover) {
        els.albumHeaderCover.style.backgroundImage = playlistCover ? `url("${playlistCover}")` : 'none';
        els.albumHeaderCover.style.backgroundColor = '#333';
      }
      if (els.albumHeaderTitle) els.albumHeaderTitle.textContent = playlist.name;
      if (els.albumHeaderArtist) els.albumHeaderArtist.textContent = 'Sua Playlist';
      if (els.albumHeaderCount) els.albumHeaderCount.textContent = `${valid.length} faixas`;
      const sub = header.querySelector('.btn-subscribe-header');
      if (sub) sub.style.display = 'none';
      let eb = header.querySelector('.btn-edit-cover');
      if (!eb) {
        eb = document.createElement('button'); eb.className = 'btn-edit-cover'; eb.textContent = 'Editar Capa';
        eb.setAttribute('aria-label', 'Editar capa da playlist');
        eb.addEventListener('click', () => window.editarCapaPlaylist(playlistId));
        header.appendChild(eb);
      }
    }
    renderPlayerTrackList(selectedCatalogContext, currentTrackId);
  } catch (e) {
    if (e.name === 'AbortError' || reqId !== catalogRequestId) return;
    console.warn('[player] Falha ao abrir playlist:', e);
    showToast('Erro ao carregar playlist.');
  } finally {
    if (reqId === catalogRequestId) setCatalogLoading(false);
  }
};

// A rádio agora vive como ABA do player (startRadio abaixo): monta a
// fila embaralhada da discografia inteira e toca com repeat 'all' —
// sem depender de fila salva no sessionStorage.

// ─── BOOT ───
async function bootPlayer() {
  if (isBooted) return;
  isBooted = true;
  setupMediaSessionHandlers();

  els.playBtn?.addEventListener('click', window.playerPlay);
  els.progressBar?.addEventListener('click', (e) => {
    if (!currentAudio || !Number.isFinite(currentAudio.duration) || currentAudio.duration <= 0) return;
    const r = els.progressBar.getBoundingClientRect();
    if (r.width <= 0) return;
    const p = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    currentAudio.currentTime = p * currentAudio.duration;
    try { updateProgressUI(); } catch (err) { console.warn(err); }
  });
  els.progressBar?.addEventListener('keydown', (e) => {
    if (!currentAudio || !Number.isFinite(currentAudio.duration) || currentAudio.duration <= 0) return;
    let handled = true;
    if (e.key === 'ArrowRight') { e.preventDefault(); currentAudio.currentTime = Math.min(currentAudio.duration, currentAudio.currentTime + 5); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); currentAudio.currentTime = Math.max(0, currentAudio.currentTime - 5); }
    else if (e.key === 'Home') { e.preventDefault(); currentAudio.currentTime = 0; }
    else if (e.key === 'End') { e.preventDefault(); currentAudio.currentTime = currentAudio.duration; }
    else { handled = false; }
    if (handled) { try { updateProgressUI(); } catch (err) { console.warn(err); } }
  });
  els.fullscreenBtn?.addEventListener('click', () => {
    if (!els.container || typeof els.container.requestFullscreen !== 'function') return;
    if (!document.fullscreenElement) els.container.requestFullscreen().catch(e => console.warn(e));
    else { try { document.exitFullscreen().catch(e => console.warn(e)); } catch (e) {} }
  });
  els.miniPlayBtn?.addEventListener('click', () => window.playerPlay());
  els.miniNextBtn?.addEventListener('click', () => window.playerNext(false));
  els.miniPrevBtn?.addEventListener('click', () => window.playerPrev());
  els.miniOpenBtn?.addEventListener('click', () => switchTab('player'));

  // ─── Mini-player retrátil (alça superior recolhe/expande) ───
  const miniCollapseBtn = document.getElementById('miniCollapseBtn');
  if (miniCollapseBtn && els.miniPlayer) {
    let miniCollapsed = false;
    try { miniCollapsed = sessionStorage.getItem('mini_collapsed') === 'true'; } catch {}
    const applyMiniCollapse = (on) => {
      els.miniPlayer.classList.toggle('is-collapsed', on);
      miniCollapseBtn.setAttribute('aria-expanded', on ? 'false' : 'true');
      miniCollapseBtn.setAttribute('aria-label', on ? 'Expandir mini-player' : 'Recolher mini-player');
      miniCollapseBtn.title = on ? 'Expandir mini-player' : 'Recolher mini-player';
    };
    applyMiniCollapse(miniCollapsed);
    miniCollapseBtn.addEventListener('click', () => {
      miniCollapsed = !miniCollapsed;
      try { sessionStorage.setItem('mini_collapsed', String(miniCollapsed)); } catch {}
      applyMiniCollapse(miniCollapsed);
    });
  }

  // ─── Controles da aba Rádio (espelham os da aba player) ───
  document.getElementById('radioPlayBtn')?.addEventListener('click', () => {
    if (!radioIsActive() && (!currentAudio || !currentAudio.src)) { startRadio(); return; }
    requestTogglePlay();
  });
  document.getElementById('radioNextBtn')?.addEventListener('click', () => window.playerNext(false));
  document.getElementById('radioPrevBtn')?.addEventListener('click', () => window.playerPrev());
  document.getElementById('radioShuffleBtn')?.addEventListener('click', () => window.toggleShuffle());
  document.getElementById('radioRepeatBtn')?.addEventListener('click', () => window.toggleRepeat());
  const radioBar = document.getElementById('radioProgressBar');
  radioBar?.addEventListener('click', (e) => {
    if (!currentAudio || !Number.isFinite(currentAudio.duration) || currentAudio.duration <= 0) return;
    const r = radioBar.getBoundingClientRect();
    if (r.width <= 0) return;
    const p = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    currentAudio.currentTime = p * currentAudio.duration;
    try { updateProgressUI(); } catch (err) { console.warn(err); }
  });
  renderRadioTab();
  document.getElementById('shuffleBtn')?.addEventListener('click', window.toggleShuffle);
  document.getElementById('repeatBtn')?.addEventListener('click', window.toggleRepeat);

  // Botão de curtir do miniplayer mantido aqui
  document.getElementById('miniLikeBtn')?.addEventListener('click', () => {
    if (!currentTrackId) return;
    const key = `jm_like_${currentTrackId}`;
    const lk = getLikeState(key);
    if (setLikeState(key, !lk)) { syncLikeUI(currentTrackId, !lk); showToast(!lk ? 'Curtido!' : 'Removido'); }
  });

  document.getElementById('miniShareBtn')?.addEventListener('click', async () => {
    if (!currentTrackMeta) return;
    const url = `${location.origin}/player.html?id=${encodeURIComponent(currentTrackId)}`;
    const sd = { title: `${currentTrackMeta.title} — Joseph Matthos`, url };
    if (navigator.share) { try { await navigator.share(sd); return; } catch {} }
    if (navigator.clipboard) { try { await navigator.clipboard.writeText(url); showToast('Link copiado!'); } catch { showToast('Erro.'); } }
  });

  document.getElementById('miniMuteBtn')?.addEventListener('click', () => {
    if (!currentAudio) return;
    currentAudio.muted = !currentAudio.muted;
    const btn = document.getElementById('miniMuteBtn');
    if (btn) {
      btn.innerHTML = currentAudio.muted
        ? `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>`
        : `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`;
    }
  });

  els.playBtn?.setAttribute('aria-label', 'Play/Pause');
  els.fullscreenBtn?.setAttribute('aria-label', 'Alternar tela cheia');
  els.miniPlayBtn?.setAttribute('aria-label', 'Play/Pause');
  els.miniNextBtn?.setAttribute('aria-label', 'Próxima faixa');
  els.miniPrevBtn?.setAttribute('aria-label', 'Faixa anterior');
  els.miniOpenBtn?.setAttribute('aria-label', 'Abrir player');

  const shuffleBtn = document.getElementById('shuffleBtn');
  if (shuffleBtn) {
    shuffleBtn.style.color = shuffleEnabled ? 'var(--green)' : 'var(--text-dim)';
    shuffleBtn.setAttribute('aria-label', shuffleEnabled ? 'Desativar aleatório' : 'Ativar aleatório');
    shuffleBtn.setAttribute('aria-pressed', shuffleEnabled ? 'true' : 'false');
  }
  const repeatBtn = document.getElementById('repeatBtn');
  if (repeatBtn) {
    repeatBtn.style.color = repeatMode !== 'off' ? 'var(--green)' : 'var(--text-dim)';
    repeatBtn.setAttribute('aria-label', `Repetição: ${repeatMode === 'off' ? 'desligada' : repeatMode === 'all' ? 'álbum' : 'música'}`);
    repeatBtn.setAttribute('aria-pressed', repeatMode !== 'off' ? 'true' : 'false');
  }

  const params = new URLSearchParams(window.location.search);
  const trackId = params.get('id');
  if (trackId) {
    const result = await playTrack(trackId, { contextHint: null });
    if (shouldAdvanceQueue(result) && shuffleEnabled && currentPlaybackContext) initShuffleState(currentPlaybackContext, trackId);
  } else if (params.get('radio') === 'true' || radioIsActive()) {
    // Rádio: aba dedicada, fila embaralhada da discografia inteira.
    switchTab('radio');
    await startRadio();
  } else if (els.title) els.title.textContent = 'Nenhuma faixa selecionada';
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootPlayer, { once: true });
else bootPlayer();
// js/player.js — v33.6 (Curtida apenas no miniplayer)
'use strict';

const DEFAULT_COVER = '/assets/img/tema.webp';
const MAX_SHUFFLE_HISTORY = 50;
const MAX_PLAYLIST_TRACKS = 50;
const MAX_PLAYLIST_NAME = 100;
const AUDIO_PREPARE_TIMEOUT_MS = 20000;
const MAX_DATA_IMAGE_LENGTH = 2 * 1024 * 1024;
const ALLOWED_DATA_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

// ─── UTILS ───
function formatTime(secs) {
  const v = Number(secs);
  if (!Number.isFinite(v) || v < 0) return '0:00';
  return `${Math.floor(v/60)}:${String(Math.floor(v%60)).padStart(2, '0')}`;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}
function normalizeTrackId(v) {
  if (v == null || typeof v === 'object') return null;
  const id = String(v).trim();
  if (!id || id.length > 128) return null;
  return id;
}
function normalizeCoverUrl(url, fallback = DEFAULT_COVER) {
  if (typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith('data:image/')) {
    if (trimmed.length > MAX_DATA_IMAGE_LENGTH) return fallback;
    const semi = trimmed.indexOf(';');
    if (semi === -1) return fallback;
    const mime = trimmed.slice(5, semi).toLowerCase();
    if (!ALLOWED_DATA_IMAGE_TYPES.has(mime)) return fallback;
    return trimmed;
  }
  try {
    const p = new URL(trimmed, window.location.origin);
    if (p.protocol === 'https:' || (p.protocol === 'http:' && window.location.hostname === 'localhost')) return p.href;
  } catch {}
  return fallback;
}
function isValidTrack(t) {
  if (!t || typeof t !== 'object') return false;
  if (!normalizeTrackId(t.id)) return false;
  if (typeof t.title !== 'string' || !t.title.trim()) return false;
  if (t.artist !== undefined && typeof t.artist !== 'string') return false;
  if (t.durationSeconds !== undefined && t.durationSeconds !== null && (!Number.isFinite(t.durationSeconds) || t.durationSeconds < 0)) return false;
  if (t.albumId !== undefined && t.albumId !== null && !normalizeTrackId(t.albumId)) return false;
  return true;
}
function isValidPlaybackContext(ctx) {
  if (!ctx || typeof ctx !== 'object') return false;
  if (typeof ctx.type !== 'string' || !ctx.type) return false;
  if (!normalizeTrackId(ctx.id)) return false;
  if (!Array.isArray(ctx.tracks)) return false;
  return ctx.tracks.every(isValidTrack);
}
function formatDuration(sec, locked) {
  if (locked) return '🔒';
  if (sec === undefined || sec === null) return '--:--';
  if (sec === 0) return '0:00';
  return formatTime(sec);
}
function generateId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
function showToast(msg) {
  try {
    const ex = document.getElementById('playerToast');
    if (ex) ex.remove();
    const t = document.createElement('div');
    t.id = 'playerToast';
    t.textContent = msg;
    document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add('visible'));
    setTimeout(() => { t.classList.remove('visible'); setTimeout(() => t.remove(), 300); }, 2500);
  } catch (e) { console.warn('[player] Falha ao exibir toast:', e); }
}
function getLikeState(k) { try { return localStorage.getItem(k) === '1'; } catch { return false; } }
function setLikeState(k, v) { try { localStorage.setItem(k, v ? '1' : '0'); return true; } catch { return false; } }

class AlbumError extends Error {
  constructor(msg, reason) { super(msg); this.name = 'AlbumError'; this.reason = reason; }
}
const NON_FALLBACK_ALBUM_REASONS = new Set(['auth','rate-limit','integrity','unknown','server','network']);
const AUTH_ALBUM_CODES = new Set(['ALBUM_PRIVATE','ACCESS_DENIED','ACCESS_FORBIDDEN','SUBSCRIPTION_REQUIRED','PREMIUM_REQUIRED','FORBIDDEN']);

// ─── PLAYLIST STORAGE ───
function getPlaylists() {
  try {
    const data = JSON.parse(localStorage.getItem('jm_playlists') || '[]');
    if (!Array.isArray(data)) return [];
    const seen = new Set();
    const result = [];
    for (const p of data) {
      if (!p || typeof p !== 'object') continue;
      const id = typeof p.id === 'string' ? p.id.trim() : '';
      const name = typeof p.name === 'string' ? p.name.trim().substring(0, MAX_PLAYLIST_NAME) : '';
      if (!id || id.length > 128 || !name || seen.has(id)) continue;
      seen.add(id);
      if (!Array.isArray(p.tracks)) continue;
      const ts = new Set();
      const tracks = [];
      for (const t of p.tracks) {
        const tid = normalizeTrackId(t);
        if (!tid || ts.has(tid)) continue;
        ts.add(tid);
        tracks.push(tid);
        if (tracks.length >= MAX_PLAYLIST_TRACKS) break;
      }
      let coverUrl = '';
      try { coverUrl = normalizeCoverUrl(p.coverUrl, ''); } catch { coverUrl = ''; }
      result.push({ id, name, coverUrl, tracks });
    }
    return result;
  } catch { return []; }
}
function savePlaylists(pl) {
  try { localStorage.setItem('jm_playlists', JSON.stringify(pl)); return true; }
  catch { showToast('Erro ao salvar playlist.'); return false; }
}
function createPlaylistWithTrack(name, trackId) {
  const n = String(name || '').trim().substring(0, MAX_PLAYLIST_NAME);
  const tid = normalizeTrackId(trackId);
  if (!n || !tid) return null;
  const pl = getPlaylists();
  const p = { id: generateId(), name: n, tracks: [tid], coverUrl: '' };
  pl.push(p);
  if (!savePlaylists(pl)) return null;
  return p;
}
function createPlaylist(name) {
  const n = String(name || '').trim().substring(0, MAX_PLAYLIST_NAME);
  if (!n) return null;
  const pl = getPlaylists();
  const p = { id: generateId(), name: n, tracks: [], coverUrl: '' };
  pl.push(p);
  if (!savePlaylists(pl)) return null;
  return p;
}
function addTrackToPlaylist(id, trackId) {
  const pl = getPlaylists();
  const p = pl.find(x => x.id === id);
  const tid = normalizeTrackId(trackId);
  if (!p || !tid) return 'error';
  if (p.tracks.includes(tid)) return 'duplicate';
  if (p.tracks.length >= MAX_PLAYLIST_TRACKS) return 'limit_reached';
  p.tracks.push(tid);
  if (!savePlaylists(pl)) return 'error';
  return 'added';
}
function removePlaylist(id) {
  let pl = getPlaylists();
  if (!pl.some(p => p.id === id)) return false;
  pl = pl.filter(p => p.id !== id);
  return savePlaylists(pl);
}

// ─── ELS ───
const els = {
  container: document.getElementById('playerContainer'),
  cover: document.getElementById('playerCover'),
  title: document.getElementById('playerTitle'),
  artist: document.getElementById('playerArtist'),
  playBtn: document.getElementById('playBtn'),
  playIcon: document.getElementById('playIcon'),
  progressBar: document.getElementById('progressBar'),
  progressFill: document.getElementById('progressFill'),
  currentTime: document.getElementById('currentTime'),
  duration: document.getElementById('duration'),
  musicList: document.getElementById('musicList'),
  albumHeaderCover: document.getElementById('albumHeaderCover'),
  albumHeaderTitle: document.getElementById('albumHeaderTitle'),
  albumHeaderArtist: document.getElementById('albumHeaderArtist'),
  albumHeaderCount: document.getElementById('albumHeaderCount'),
  fullscreenBtn: document.getElementById('fullscreenBtn'),
  shuffleBtn: document.getElementById('shuffleBtn'),
  repeatBtn: document.getElementById('repeatBtn'),
  miniPlayer: document.getElementById('miniPlayer'),
  miniCover: document.getElementById('miniCover'),
  miniTitle: document.getElementById('miniTitle'),
  miniArtist: document.getElementById('miniArtist'),
  miniPlayBtn: document.getElementById('miniPlayBtn'),
  miniNextBtn: document.getElementById('miniNextBtn'),
  miniPrevBtn: document.getElementById('miniPrevBtn'),
  miniOpenBtn: document.getElementById('miniOpenBtn'),
  playlistsContainer: document.getElementById('playlistsContainer')
};

// ─── STATE ───
let currentAudio = null;
let currentTrackId = null;
let currentTrackMeta = null;
let currentPlaybackContext = null;
let selectedCatalogContext = null;

let shuffleQueue = [];
let shuffleHistory = [];
let shuffleHistoryIndex = -1;
let shuffleQueueContextKey = null;
let shuffleQueueVersion = 0;
let shuffleEnabled = false;
let repeatMode = 'off';

let playbackRequestId = 0;
let catalogRequestId = 0;
let navigationRequestId = 0;
let commitRequestId = 0;
let activeRestoreId = 0;
let playbackOwnerToken = 0;
let playbackOwnerOperationId = 0;
let manualPauseOperationId = 0;
let playbackAbortController = null;
let catalogAbortController = null;
let updateInterval = null;
let isBuffering = false;
let isBooted = false;

const snapshotRefs = new Map();

// ─── Propriedade da reprodução ───
function takePlaybackOwnership(operationId) {
  ++playbackOwnerToken;
  playbackOwnerOperationId = operationId;
  cancelPendingPreparation();
  return playbackOwnerToken;
}
function isPlaybackOwner(operationId, ownerToken) {
  return operationId === playbackOwnerOperationId &&
    (ownerToken === undefined || ownerToken === playbackOwnerToken);
}
function cancelPendingPreparation() {
  if (!playbackAbortController) return;
  try { playbackAbortController.abort(); } catch {}
  playbackAbortController = null;
}
function createPlaybackRequest() {
  cancelPendingPreparation();
  playbackAbortController = new AbortController();
  return playbackAbortController;
}
function createCatalogRequest() {
  if (catalogAbortController) { try { catalogAbortController.abort(); } catch {} }
  catalogAbortController = new AbortController();
  return catalogAbortController;
}
function safeDisposeAudio(audio) {
  if (!audio) return;
  if (audio === currentAudio) return;
  if ((snapshotRefs.get(audio) || 0) > 0) return;
  try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch {}
}
function registerSnapshot(snapshot) {
  const audio = snapshot?.audio;
  if (!audio) return;
  snapshotRefs.set(audio, (snapshotRefs.get(audio) || 0) + 1);
}
function releaseSnapshot(snapshot) {
  const audio = snapshot?.audio;
  if (!audio) return;
  if (snapshot.released) return;
  snapshot.released = true;
  const count = snapshotRefs.get(audio) || 0;
  if (count <= 1) snapshotRefs.delete(audio);
  else snapshotRefs.set(audio, count - 1);
}
function releaseAndDisposeSnapshot(snapshot) {
  if (!snapshot?.audio) return;
  const audio = snapshot.audio;
  releaseSnapshot(snapshot);
  safeDisposeAudio(audio);
}

async function fetchInBatches(ids, signal, fn, chunk = 3) {
  const out = [];
  for (let i = 0; i < ids.length; i += chunk) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    out.push(...(await Promise.all(ids.slice(i, i + chunk).map(id => fn(id, signal)))));
  }
  return out;
}
function contextKey(ctx) {
  return ctx ? `${ctx.type}:${ctx.id}` : null;
}
function generateShuffleQueue(tracks, currentId) {
  const seen = new Set();
  const idx = [];
  for (let i = 0; i < tracks.length; i++) {
    const id = String(tracks[i].id);
    if (id === String(currentId) || seen.has(id)) continue;
    seen.add(id);
    idx.push(i);
  }
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}
function initShuffleState(context, trackId) {
  shuffleQueueContextKey = contextKey(context);
  ++shuffleQueueVersion;
  if (!shuffleEnabled || !context || context.tracks.length <= 1) {
    shuffleQueue = [];
    shuffleHistory = trackId ? [String(trackId)] : [];
    shuffleHistoryIndex = trackId ? 0 : -1;
    return;
  }
  shuffleQueue = generateShuffleQueue(context.tracks, trackId);
  shuffleHistory = [String(trackId)];
  shuffleHistoryIndex = 0;
}
function shuffleQueueMatchesContext(expectedVersion) {
  if (!shuffleEnabled) return false;
  if (shuffleQueueContextKey === null) return false;
  if (shuffleQueueContextKey !== contextKey(currentPlaybackContext)) return false;
  if (expectedVersion !== undefined && expectedVersion !== shuffleQueueVersion) return false;
  return true;
}
function shouldAdvanceQueue(result) {
  if (!result || !result.committed) return false;
  if (result.playbackStarted) return true;
  return result.reason === 'not-allowed' || result.reason === 'manual-pause';
}
function setBuffering(value) {
  isBuffering = Boolean(value);
  if (els.container) els.container.classList.toggle('is-buffering', isBuffering);
}
function renderCurrentCatalog(highlightId = null) {
  const ctx = selectedCatalogContext || currentPlaybackContext;
  if (!ctx || !Array.isArray(ctx.tracks)) return;
  const belongs = highlightId != null && ctx.tracks.some(t => String(t.id) === String(highlightId));
  renderPlayerTrackList(ctx, belongs ? highlightId : null);
}
function setCatalogLoading(loading) {
  const targets = [els.musicList, document.getElementById('albumTracklistHeader')].filter(Boolean);
  for (const el of targets) {
    if (loading) {
      el.style.opacity = '0.5';
      el.style.pointerEvents = 'none';
      el.setAttribute('aria-busy', 'true');
    } else {
      el.style.opacity = '';
      el.style.pointerEvents = '';
      el.removeAttribute('aria-busy');
    }
  }
}

// ─── Sincronização de Curtida (Agora apenas no miniplayer) ───
function syncLikeUI(trackId, isLiked) {
  const miniLikeBtn = document.getElementById('miniLikeBtn');
  if (miniLikeBtn && currentTrackId === String(trackId)) {
    miniLikeBtn.classList.toggle('active', isLiked);
    miniLikeBtn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  }
}

// ─── Limpeza completa da UI ───
function clearPlayerUI() {
  try { if (els.title) els.title.textContent = 'Nenhuma faixa selecionada'; } catch (e) { console.warn(e); }
  try { if (els.artist) els.artist.textContent = ''; } catch (e) { console.warn(e); }
  try { if (els.cover) els.cover.src = DEFAULT_COVER; } catch (e) { console.warn(e); }
  try { if (els.container) els.container.style.setProperty('--player-bg', `url('${DEFAULT_COVER}')`); } catch (e) { console.warn(e); }
  try { if (els.miniCover) els.miniCover.style.backgroundImage = `url('${DEFAULT_COVER}')`; } catch (e) { console.warn(e); }
  try { if (els.miniTitle) els.miniTitle.textContent = ''; } catch (e) { console.warn(e); }
  try { if (els.miniArtist) els.miniArtist.textContent = ''; } catch (e) { console.warn(e); }
  try {
    if (els.playIcon) els.playIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
    if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  } catch (e) { console.warn(e); }
  try { resetProgressUI(); } catch (e) { console.warn(e); }
  try { const lc = document.getElementById('lyricsContent'); if (lc) lc.innerHTML = '<p class="lyrics-empty">Nenhuma letra sincronizada.</p>'; } catch (e) { console.warn(e); } // LYR-01
  try { if ('mediaSession' in navigator) navigator.mediaSession.metadata = null; } catch (e) { console.warn(e); }
}

async function restorePlaybackSnapshot(snapshot, operationId, restoreId, ownerToken) {
  if (!snapshot) return { restored: false, reason: 'no-snapshot' };

  const restoreIsCurrent = () =>
    isPlaybackOwner(operationId, ownerToken) &&
    operationId === commitRequestId &&
    (restoreId === undefined || restoreId === activeRestoreId);

  if (!restoreIsCurrent()) {
    releaseAndDisposeSnapshot(snapshot);
    return { restored: false, reason: 'restore-revoked-before-state' };
  }

  releaseSnapshot(snapshot);
  currentAudio = snapshot.audio;
  currentTrackId = snapshot.trackId;
  currentTrackMeta = snapshot.trackMeta;
  currentPlaybackContext = snapshot.playbackContext;

  try { setBuffering(false); } catch (e) { console.warn(e); }

  if (!snapshot.audio) {
    try { clearPlayerUI(); } catch (e) { console.warn(e); }
    try { renderCurrentCatalog(snapshot.trackId); } catch (e) { console.warn(e); }
    return { restored: true, playbackStarted: false };
  }

  if (snapshot.trackMeta) {
    try { updatePlayerUI(snapshot.trackMeta); } catch (e) { console.warn(e); }
    try { renderLyrics(snapshot.trackMeta); } catch (e) { console.warn(e); } // LYR-01: restaura a letra junto com o snapshot
  }
  try { renderCurrentCatalog(snapshot.trackId); } catch (e) { console.warn(e); }

  try {
    if (Number.isFinite(snapshot.currentTime) && snapshot.currentTime >= 0) {
      snapshot.audio.currentTime = snapshot.currentTime;
    }
  } catch {}
  try { updateProgressUI(); } catch (e) { console.warn(e); }

  if (snapshot.wasPaused) {
    try {
      if (els.playIcon) els.playIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
      if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    } catch {}
    return { restored: true, playbackStarted: false };
  }

  if (!restoreIsCurrent()) {
    return { restored: false, reason: 'restore-revoked-before-play' };
  }

  const result = await attemptPlay(snapshot.audio);

  if (!restoreIsCurrent()) {
    if (currentAudio !== snapshot.audio) {
      try { snapshot.audio.pause(); } catch {}
      safeDisposeAudio(snapshot.audio);
    }
    return { restored: false, reason: 'restore-revoked-after-play' };
  }

  return { restored: true, playbackStarted: result.started, reason: result.reason };
}

// ─── ABAS ───
const tabs = document.querySelectorAll('.mobile-tab');
const tabContents = document.querySelectorAll('.tab-content');
function updateTabState(activeTab) {
  const name = activeTab?.dataset.tab;
  if (!name) return;
  tabs.forEach(t => { const on = t === activeTab; t.classList.toggle('active', on); t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1; });
  tabContents.forEach(c => { const on = c.id === `tab-${name}`; c.classList.toggle('active', on); c.hidden = !on; });
  if (els.miniPlayer) els.miniPlayer.style.display = (name !== 'player' && currentTrackId) ? 'flex' : 'none';
  if (name === 'albums') renderAlbumsTab();
  if (name === 'playlists') renderPlaylistsTab();
  if (name === 'radio') renderRadioTab();
}
tabs.forEach(t => t.addEventListener('click', () => updateTabState(t)));
function switchTab(name) { const b = document.querySelector(`.mobile-tab[data-tab="${name}"]`); if (b) updateTabState(b); }

// ─── CATÁLOGO ───
async function renderAlbumsTab() {
  const container = document.getElementById('albumsList');
  if (!container) return;
  const ctrl = createCatalogRequest();
  const reqId = ++catalogRequestId;
  const loadingEl = document.createElement('p');
  loadingEl.style.cssText = 'text-align:center;color:#aaa;padding:1rem;';
  loadingEl.textContent = 'Carregando...';
  if (!container.querySelector('.album-card')) {
    container.innerHTML = '';
    container.appendChild(loadingEl);
  } else {
    container.setAttribute('aria-busy', 'true');
    container.style.opacity = '0.6';
  }
  try {
    const res = await fetch('/api/public', { signal: ctrl.signal });
    if (!res.ok) throw new Error('Falha de rede');
    const data = await res.json();
    if (reqId !== catalogRequestId) return;
    if (!data.ok || !Array.isArray(data.albums)) throw new Error('Falha.');
    container.innerHTML = '';
    data.albums.forEach(album => {
      if (!album || !normalizeTrackId(album.id)) return;
      if (typeof album.title !== 'string' || !album.title.trim()) return;
      const card = document.createElement('div');
      card.className = 'album-card';
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `Abrir álbum ${album.title}`);
      const img = document.createElement('img');
      img.src = normalizeCoverUrl(album.coverUrl); img.alt = '';
      const info = document.createElement('div'); info.className = 'album-info';
      const t = document.createElement('div'); t.className = 'album-title'; t.textContent = album.title;
      const s = document.createElement('div'); s.className = 'album-sub'; s.textContent = `${album.tracks?.length || 0} faixas`;
      info.append(t, s); card.append(img, info);
      card.addEventListener('click', () => window.abrirAlbum(album.id));
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); window.abrirAlbum(album.id); } });
      container.appendChild(card);
    });
  } catch (e) {
    if (e.name === 'AbortError' || reqId !== catalogRequestId) return;
    if (!container.querySelector('.album-card')) {
      container.innerHTML = `<p style="color:var(--danger);text-align:center;">${esc(e.message)}</p>`;
    } else {
      showToast(e.message || 'Falha ao carregar catálogo.');
    }
  } finally {
    if (reqId === catalogRequestId) {
      container.removeAttribute('aria-busy');
      container.style.opacity = '';
    }
  }
}

function renderPlaylistsTab() {
  const c = els.playlistsContainer; if (!c) return;
  const pl = getPlaylists(); c.innerHTML = '';
  const h = document.createElement('div'); h.className = 'playlist-header';
  const t = document.createElement('h2'); t.textContent = 'Minhas Playlists'; h.appendChild(t);
  const b = document.createElement('button'); b.className = 'btn-new-playlist'; b.textContent = '+ Nova';
  b.setAttribute('aria-label', 'Criar nova playlist');
  b.addEventListener('click', () => window.criarPlaylistModal()); h.appendChild(b); c.appendChild(h);
  if (!pl.length) {
    const p = document.createElement('p'); p.style.cssText = 'text-align:center;color:#aaa;padding:2rem;';
    p.textContent = 'Nenhuma playlist criada.'; c.appendChild(p); return;
  }
  pl.forEach(p => {
    const card = document.createElement('div'); card.className = 'playlist-card';
    const info = document.createElement('div'); info.className = 'playlist-info';
    info.setAttribute('role', 'button');
    info.setAttribute('tabindex', '0');
    info.setAttribute('aria-label', `Abrir playlist ${p.name}`);
    const t = document.createElement('h3'); t.textContent = p.name;
    const s = document.createElement('p'); s.textContent = `${p.tracks.length} faixas`;
    info.append(t, s);
    info.addEventListener('click', () => window.abrirPlaylist(p.id));
    info.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); window.abrirPlaylist(p.id); } });
    const d = document.createElement('button'); d.className = 'playlist-delete-btn'; d.title = 'Excluir'; d.setAttribute('aria-label', `Excluir playlist ${p.name}`); d.textContent = '🗑️';
    d.addEventListener('click', (e) => { e.stopPropagation(); window.deletarPlaylist(p.id); });
    card.append(info, d); c.appendChild(card);
  });
}

window.criarPlaylistModal = () => {
  const n = prompt('Nome da nova playlist:');
  if (n && n.trim()) { const c = createPlaylist(n); if (c) { renderPlaylistsTab(); showToast('Playlist criada!'); } else showToast('Erro.'); }
};
window.deletarPlaylist = (id) => {
  if (confirm('Excluir esta playlist?')) { if (removePlaylist(id)) { renderPlaylistsTab(); showToast('Excluída.'); } else showToast('Erro.'); }
};

window.editarCapaPlaylist = (id) => {
  const pl = getPlaylists(); 
  const p = pl.find(x => x.id === id); 
  if (!p) return;

  document.getElementById('editCoverModalOverlay')?.remove();

  const ov = document.createElement('div'); 
  ov.className = 'playlist-modal-overlay'; 
  ov.id = 'editCoverModalOverlay';
  ov.setAttribute('role', 'dialog'); 
  ov.setAttribute('aria-modal', 'true'); 
  ov.setAttribute('aria-label', 'Editar Capa da Playlist');

  const m = document.createElement('div'); 
  m.className = 'playlist-modal';
  
  const h = document.createElement('h3'); 
  h.textContent = 'Editar Capa'; 
  m.appendChild(h);

  const form = document.createElement('div');
  form.style.display = 'flex';
  form.style.flexDirection = 'column';
  form.style.gap = '1rem';

  const urlGroup = document.createElement('div');
  urlGroup.className = 'form-group';
  const urlLabel = document.createElement('label');
  urlLabel.textContent = 'URL da Imagem';
  const urlInput = document.createElement('input');
  urlInput.type = 'text';
  urlInput.placeholder = 'https://...';
  urlInput.value = p.coverUrl || '';
  urlGroup.append(urlLabel, urlInput);
  form.appendChild(urlGroup);

  const uploadBtn = document.createElement('button');
  uploadBtn.className = 'btn btn-outline';
  uploadBtn.type = 'button';
  uploadBtn.innerHTML = '📁 Escolher do Dispositivo';
  uploadBtn.style.width = '100%';
  
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.style.display = 'none';
  
  uploadBtn.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const mime = typeof file.type === 'string' ? file.type.toLowerCase() : '';
    if (!mime.startsWith('image/')) { showToast('Arquivo não é uma imagem.'); fileInput.value = ''; return; }
    if (mime === 'image/svg+xml') { showToast('SVG não é permitido. Use PNG, JPEG ou WebP.'); fileInput.value = ''; return; }
    if (file.size > 2 * 1024 * 1024) { showToast('Imagem muito grande (máx 2MB).'); fileInput.value = ''; return; }
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        if (typeof ev.target?.result !== 'string') { showToast('Falha ao ler imagem.'); return; }
        const normalized = normalizeCoverUrl(ev.target.result, '');
        if (!normalized) { showToast('Formato de imagem não suportado.'); return; }
        const probe = new Image();
        probe.onload = () => {
          try {
            if (probe.naturalWidth > 4096 || probe.naturalHeight > 4096) {
              showToast('Dimensões de imagem muito grandes.');
              return;
            }
            urlInput.value = normalized;
            showToast('Imagem carregada!');
          } catch { showToast('Falha ao processar imagem.'); }
        };
        probe.onerror = () => { showToast('Arquivo de imagem inválido ou corrompido.'); };
        probe.src = normalized;
      } catch { showToast('Falha ao ler imagem.'); }
    };
    reader.onerror = () => { showToast('Falha ao ler imagem.'); };
    reader.readAsDataURL(file);
  });

  form.append(uploadBtn, fileInput);
  m.appendChild(form);

  const ac = document.createElement('div'); 
  ac.className = 'playlist-modal-actions';
  
  const cb = document.createElement('button'); 
  cb.textContent = 'Cancelar'; 
  cb.addEventListener('click', () => ov.remove());
  
  const sb = document.createElement('button'); 
  sb.className = 'save'; 
  sb.textContent = 'Salvar'; 
  sb.addEventListener('click', () => {
    const newUrl = urlInput.value.trim();
    p.coverUrl = normalizeCoverUrl(newUrl, '');
    if (savePlaylists(pl)) { showToast('Capa atualizada!'); ov.remove(); window.abrirPlaylist(id); }
    else showToast('Erro ao salvar.');
  });

  ac.append(cb, sb); 
  m.appendChild(ac); 
  ov.appendChild(m); 
  document.body.appendChild(ov);
};

window.abrirModalAdicionarPlaylist = (trackId) => {
  document.getElementById('playlistModalOverlay')?.remove();
  const pl = getPlaylists();
  const ov = document.createElement('div'); ov.className = 'playlist-modal-overlay'; ov.id = 'playlistModalOverlay';
  ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Adicionar à playlist');
  const m = document.createElement('div'); m.className = 'playlist-modal';
  const h = document.createElement('h3'); h.textContent = 'Adicionar à Playlist'; m.appendChild(h);
  if (!pl.length) { const p = document.createElement('p'); p.style.color = '#aaa'; p.textContent = 'Nenhuma playlist.'; m.appendChild(p); }
  else {
    const l = document.createElement('div'); l.className = 'playlist-tracks-list';
    pl.forEach(p => {
      const card = document.createElement('div'); card.className = 'playlist-card'; card.style.padding = '0.5rem';
      card.setAttribute('role', 'button'); card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `Adicionar em ${p.name}`);
      const info = document.createElement('div'); info.className = 'playlist-info';
      const t = document.createElement('h3'); t.style.fontSize = '0.9rem'; t.textContent = p.name; info.appendChild(t);
      card.appendChild(info);
      card.addEventListener('click', () => window.adicionarTrackPlaylist(p.id, trackId));
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); window.adicionarTrackPlaylist(p.id, trackId); } });
      l.appendChild(card);
    });
    m.appendChild(l);
  }
  const ac = document.createElement('div'); ac.className = 'playlist-modal-actions';
  const cb = document.createElement('button'); cb.textContent = 'Cancelar'; cb.addEventListener('click', () => ov.remove());
  const sb = document.createElement('button'); sb.className = 'save'; sb.textContent = '+ Nova'; sb.addEventListener('click', () => window.criarPlaylistEAdicionar(trackId));
  ac.append(cb, sb); m.appendChild(ac); ov.appendChild(m); document.body.appendChild(ov);
};
window.adicionarTrackPlaylist = (id, trackId) => {
  const s = addTrackToPlaylist(id, trackId); document.getElementById('playlistModalOverlay')?.remove();
  if (s === 'added') showToast('Adicionado!'); else if (s === 'duplicate') showToast('Já está na playlist.');
  else if (s === 'limit_reached') showToast(`Limite de ${MAX_PLAYLIST_TRACKS}.`); else showToast('Erro.');
};
window.criarPlaylistEAdicionar = (trackId) => {
  document.getElementById('playlistModalOverlay')?.remove();
  const n = prompt('Nome da nova playlist:');
  if (n && n.trim()) { const p = createPlaylistWithTrack(n, trackId); if (p) { renderPlaylistsTab(); showToast('Playlist criada!'); } else showToast('Erro.'); }
};

// ─── LISTA DE MÚSICAS (Sem botão de curtir) ───
function renderPlayerTrackList(context, currentId) {
  if (!els.musicList) return;
  els.musicList.replaceChildren();
  if (els.albumHeaderCount) els.albumHeaderCount.textContent = `${context.tracks.length} faixas`;
  context.tracks.forEach((track, index) => {
    const item = document.createElement('div'); item.className = 'music-item';
    item.setAttribute('data-track-id', track.id);
    if (String(track.id) === String(currentId)) item.classList.add('playing');
    
    const nc = document.createElement('div'); nc.className = 'music-item-number';
    nc.style.cssText = 'display:flex;align-items:center;gap:12px;width:auto;min-width:60px;';
    const num = document.createElement('span'); num.className = 'num-text'; num.textContent = index + 1; num.style.cssText = 'width:20px;text-align:center;';
    const ph = document.createElement('span'); ph.className = 'play-hover'; ph.textContent = '▶'; ph.style.cssText = 'width:20px;text-align:center;';
    const img = document.createElement('img');
    img.src = normalizeCoverUrl(track.coverUrl); img.alt = '';
    img.style.cssText = 'width:40px;height:40px;border-radius:4px;object-fit:cover;flex-shrink:0;';
    img.onerror = () => { img.onerror = null; img.src = DEFAULT_COVER; };
    nc.append(num, ph, img);
    
    const info = document.createElement('div'); info.className = 'music-item-info';
    const t = document.createElement('div'); t.className = 'music-item-title'; t.textContent = track.title || 'Faixa sem título';
    const a = document.createElement('div'); a.className = 'music-item-artist';
    a.appendChild(document.createTextNode(track.artist || 'Joseph Matthos'));
    if (track.isrc) { const s = document.createElement('span'); s.className = 'music-item-isrc'; s.textContent = `ISRC: ${track.isrc}`; a.appendChild(s); }
    info.append(t, a);
    
    const act = document.createElement('div'); act.className = 'music-item-actions';
    
    // Botão Curtir (Coração) REMOVIDO daqui
    
    const d = document.createElement('span'); d.className = 'music-item-duration';
    d.textContent = formatDuration(track.durationSeconds, track.locked); act.appendChild(d);
    
    const mb = document.createElement('button'); mb.className = 'action-icon';
    mb.setAttribute('aria-label', 'Mais opções');
    mb.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>`;
    mb.addEventListener('click', (e) => { e.stopPropagation(); openOptionsMenu(track, mb); });
    act.appendChild(mb);
    
    // ESTRUTURA ORIGINAL MANTIDA PARA O CSS
    item.append(nc, info, act);
    item.addEventListener('click', () => window.tocarMusicaDaLista(String(track.id), 'user'));
    els.musicList.appendChild(item);
  });
}

function openOptionsMenu(track, anchorEl) {
  document.getElementById('trackOptionsMenu')?.remove();
  const m = document.createElement('div'); m.id = 'trackOptionsMenu'; m.className = 'track-options-menu';
  m.setAttribute('role', 'menu');
  const url = `${location.origin}/player.html?id=${encodeURIComponent(track.id)}`;
  
  m.innerHTML = `
    <button role="menuitem" data-action="share">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
      Compartilhar
    </button>
    <button role="menuitem" data-action="copy">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
      Copiar Link
    </button>
    <button role="menuitem" data-action="rent">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 12c0-1.1.9-2 2-2V6c0-1.1-.9-2-2-2H4c-1.1 0-1.99.9-1.99 2v4c1.1 0 1.99.9 1.99 2s-.89 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2z"/></svg>
      Alugar Faixa
    </button>
    <button role="menuitem" data-action="playlist">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
      Adicionar à Playlist
    </button>
  `;
  
  document.body.appendChild(m);
  const r = anchorEl.getBoundingClientRect(); const mr = m.getBoundingClientRect();
  m.style.top = `${Math.max(10, Math.min(r.bottom + 6, window.innerHeight - mr.height - 10))}px`;
  m.style.left = `${Math.max(10, Math.min(r.right - mr.width, window.innerWidth - mr.width - 10))}px`;
  const cleanup = () => { m.remove(); document.removeEventListener('click', close); document.removeEventListener('keydown', kd); };
  const close = (e) => { if (!m.contains(e.target) && e.target !== anchorEl) cleanup(); };
  const kd = (e) => { if (e.key === 'Escape') cleanup(); };
  setTimeout(() => { document.addEventListener('click', close); document.addEventListener('keydown', kd); }, 0);
  m.querySelectorAll('button[data-action]').forEach(b => {
    b.addEventListener('click', async (ev) => {
      ev.stopPropagation(); const a = b.dataset.action;
      if (a === 'share') { if (navigator.share) { try { await navigator.share({ title: track.title, url }); } catch {} } else if (navigator.clipboard) { try { await navigator.clipboard.writeText(url); showToast('Link copiado!'); } catch { showToast('Erro.'); } } }
      else if (a === 'copy') { if (navigator.clipboard) { try { await navigator.clipboard.writeText(url); showToast('Link copiado!'); } catch { showToast('Erro.'); } } }
      else if (a === 'rent') { openRentModalForTrack(track); }
      else if (a === 'playlist') { window.abrirModalAdicionarPlaylist(track.id); }
      cleanup();
    });
  });
}

// ─── MEDIA SESSION ───
function updateMediaSessionMetadata(meta) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    const cover = normalizeCoverUrl(meta.coverUrl);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta.title || 'Sem título', artist: meta.artist || 'Joseph Matthos', album: meta.albumTitle || 'Álbum',
      artwork: [96,128,192,256,384,512].map(s => ({ src: cover, sizes: `${s}x${s}` }))
    });
  } catch (e) { console.warn('[MediaSession]', e); }
}

function requestPlay() {
  if (!currentAudio || !currentAudio.src) {
    if (currentTrackId) {
      playTrack(currentTrackId);
    } else {
      showToast('Selecione uma faixa para tocar.');
      switchTab('albums');
    }
    return;
  }
  const op = ++commitRequestId;
  takePlaybackOwnership(op);
  attemptPlay(currentAudio);
}
function requestPause() {
  if (!currentAudio) return;
  manualPauseOperationId = playbackOwnerOperationId || commitRequestId;
  cancelPendingPreparation();
  if (!currentAudio.paused) { try { currentAudio.pause(); } catch {} }
}
function requestTogglePlay() {
  if (!currentAudio || !currentAudio.src) { requestPlay(); return; }
  if (!currentAudio.paused) { requestPause(); return; }
  requestPlay();
}

function setupMediaSessionHandlers() {
  if (!('mediaSession' in navigator)) return;
  // MS-01 (04/12/2026 — "todos os botões nas notificações"): conjunto
  // completo de ações — a notificação de mídia do Android/Chrome passa a
  // oferecer e responder: play, pause, anterior, próxima, -10s, +10s,
  // seek-to (arrastar na notificação) e stop.
  [['play', () => requestPlay()],
   ['pause', () => requestPause()],
   ['nexttrack', () => window.playerNext(false)],
   ['previoustrack', () => window.playerPrev()],
   ['seekbackward', (d) => { if (currentAudio && Number.isFinite(currentAudio.duration)) { currentAudio.currentTime = Math.max(0, currentAudio.currentTime - (Number(d.seekOffset) || 10)); updateProgressUI(); updatePositionState(); } }],
   ['seekforward', (d) => { if (currentAudio && Number.isFinite(currentAudio.duration)) { currentAudio.currentTime = Math.min(currentAudio.duration, currentAudio.currentTime + (Number(d.seekOffset) || 10)); updateProgressUI(); updatePositionState(); } }],
   ['seekto', (d) => {
     if (currentAudio && Number.isFinite(currentAudio.duration) && Number.isFinite(d.seekTime)) {
       currentAudio.currentTime = Math.max(0, Math.min(currentAudio.duration, Number(d.seekTime)));
       updateProgressUI();
       updatePositionState();
     }
   }],
   ['stop', () => requestPause()]
  ].forEach(([a, h]) => { try { navigator.mediaSession.setActionHandler(a, h); } catch {} });
}

// MS-01: espelha a posição real do áudio para a notificação do sistema
// (barra de progresso arrastável na tela de bloqueio/quick settings).
function updatePositionState() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  if (!currentAudio || !Number.isFinite(currentAudio.duration) || currentAudio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: currentAudio.duration,
      playbackRate: currentAudio.playbackRate || 1,
      position: Math.max(0, Math.min(currentAudio.currentTime || 0, currentAudio.duration))
    });
  } catch (e) { /* estado mudou entre frames — ignora */ }
}

function syncMediaSessionState() {
  if (!('mediaSession' in navigator)) return;
  try { navigator.mediaSession.playbackState = currentAudio && !currentAudio.paused ? 'playing' : 'paused'; } catch {}
  updatePositionState();
}

// ─── UI UPDATERS ───
// P-06 (auditoria 04/12/2026): estado de erro persistente do player.
// Antes, uma falha na preparação (áudio ausente, rede, álbum) deixava a UI
// presa em "Carregando faixa..." — só um toast efêmero avisava o usuário.
function showPlayerLoadError(err) {
  const meta = err && err.trackMeta ? err.trackMeta : null;
  try { setBuffering(false); } catch (e) { /* noop */ }
  clearInterval(updateInterval);
  if (els.title) {
    els.title.textContent = meta && meta.title
      ? meta.title
      : 'Não foi possível carregar a faixa';
  }
  if (els.artist) {
    els.artist.textContent = 'Falha ao carregar o áudio — tente novamente ou escolha outra faixa.';
  }
  if (els.playIcon) els.playIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
  if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  try { resetProgressUI(); } catch (e) { /* noop */ }
  if (els.miniTitle) els.miniTitle.textContent = meta && meta.title ? meta.title : '—';
  if (els.miniArtist) els.miniArtist.textContent = 'Falha ao carregar';
}

function updatePlayerUI(meta) {
  if (!meta) return;
  const c = normalizeCoverUrl(meta.coverUrl);
  if (els.title) els.title.textContent = meta.title;
  if (els.artist) els.artist.textContent = `${meta.artist || 'Joseph Matthos'} · ${meta.albumTitle || ''}`;
  if (els.cover) els.cover.src = c;
  if (els.container) els.container.style.setProperty('--player-bg', `url('${c}')`);
  if (els.miniCover) els.miniCover.style.backgroundImage = `url('${c}')`;
  if (els.miniTitle) els.miniTitle.textContent = meta.title;
  if (els.miniArtist) els.miniArtist.textContent = meta.artist || 'Joseph Matthos';
  // Espelho na aba Rádio (mesma faixa, cara de player).
  const radioCoverEl = document.getElementById('radioCover');
  if (radioCoverEl) radioCoverEl.src = c;
  const radioTitleEl = document.getElementById('radioTitle');
  if (radioTitleEl) radioTitleEl.textContent = meta.title;
  const radioStatusEl = document.getElementById('radioStatus');
  if (radioStatusEl) radioStatusEl.textContent = radioIsActive() && radioTrackTotal
    ? `${meta.artist || 'Joseph Matthos'} · rádio com ${radioTrackTotal} faixas na fila`
    : `${meta.artist || 'Joseph Matthos'} · ${meta.albumTitle || ''}`;
  
  // Atualiza o coração no miniplayer
  const lk = getLikeState(`jm_like_${meta.id}`);
  syncLikeUI(meta.id, lk);

  const miniMuteBtn = document.getElementById('miniMuteBtn');
  if (miniMuteBtn) {
    const isMuted = currentAudio ? currentAudio.muted : false;
    miniMuteBtn.innerHTML = isMuted
      ? `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>`
      : `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`;
  }
  updateMediaSessionMetadata(meta);
}
function resetProgressUI() {
  if (els.progressFill) els.progressFill.style.width = '0%';
  if (els.currentTime) els.currentTime.textContent = '0:00';
  if (els.duration) els.duration.textContent = '0:00';
  const mainRing = document.getElementById('progressRingCircle');
  if (mainRing) { const c = 2 * Math.PI * 40; mainRing.style.strokeDashoffset = c; }
  const miniRing = document.getElementById('miniProgressRingCircle');
  if (miniRing) { const c = 2 * Math.PI * 22; miniRing.style.strokeDashoffset = c; }
  const radioFill = document.getElementById('radioProgressFill');
  if (radioFill) radioFill.style.width = '0%';
  const radioCur = document.getElementById('radioCurrentTime');
  if (radioCur) radioCur.textContent = '0:00';
  const radioDur = document.getElementById('radioDuration');
  if (radioDur) radioDur.textContent = '0:00';
  const radioBar = document.getElementById('radioProgressBar');
  if (radioBar) {
    radioBar.setAttribute('aria-valuenow', 0);
    radioBar.setAttribute('aria-valuetext', '0:00 de 0:00');
  }
  if (els.progressBar) {
    els.progressBar.setAttribute('aria-valuenow', 0);
    els.progressBar.setAttribute('aria-valuetext', '0:00 de 0:00');
  }
}
function updateProgressUI() {
  if (!currentAudio) return;
  const s = currentAudio.currentTime || 0;
  const d = currentAudio.duration || 0;
  const percent = d > 0 ? s / d : 0;
  if (els.progressFill) els.progressFill.style.width = `${percent * 100}%`;
  if (els.currentTime) els.currentTime.textContent = formatTime(s);
  if (els.duration) els.duration.textContent = formatTime(d);
  const mainRing = document.getElementById('progressRingCircle');
  if (mainRing) { const c = 2 * Math.PI * 40; mainRing.style.strokeDashoffset = c - (percent * c); }
  const miniRing = document.getElementById('miniProgressRingCircle');
  if (miniRing) { const c = 2 * Math.PI * 22; miniRing.style.strokeDashoffset = c - (percent * c); }
  // Espelho da aba Rádio.
  const radioFill = document.getElementById('radioProgressFill');
  if (radioFill) radioFill.style.width = `${percent * 100}%`;
  const radioCur = document.getElementById('radioCurrentTime');
  if (radioCur) radioCur.textContent = formatTime(s);
  const radioDur = document.getElementById('radioDuration');
  if (radioDur) radioDur.textContent = formatTime(d);
  const radioBar = document.getElementById('radioProgressBar');
  if (radioBar) {
    radioBar.setAttribute('aria-valuenow', d > 0 ? Math.round(percent * 100) : 0);
    radioBar.setAttribute('aria-valuetext', `${formatTime(s)} de ${formatTime(d)}`);
  }
  if (els.progressBar) {
    els.progressBar.setAttribute('aria-valuenow', d > 0 ? Math.round(percent * 100) : 0);
    els.progressBar.setAttribute('aria-valuetext', `${formatTime(s)} de ${formatTime(d)}`);
  }
}
function attemptPlay(audioEl) {
  if (!audioEl || !audioEl.src) return Promise.resolve({ started: false, reason: 'no-src' });
  if (!audioEl.paused) return Promise.resolve({ started: true, reason: 'already-playing' });
  let playPromise;
  try { playPromise = audioEl.play(); }
  catch (syncErr) {
    console.error('[player] play() lançou sincronamente:', syncErr);
    showToast('Não foi possível iniciar a reprodução.');
    return Promise.resolve({ started: false, reason: 'failed' });
  }
  if (!playPromise || typeof playPromise.then !== 'function') {
    return Promise.resolve({ started: !audioEl.paused, reason: audioEl.paused ? 'play-no-promise' : 'started' });
  }
  return playPromise
    .then(() => ({ started: true, reason: 'started' }))
    .catch(err => {
      if (err.name === 'AbortError') return { started: false, reason: 'aborted' };
      if (err.name === 'NotAllowedError') { showToast('Toque em play para iniciar.'); return { started: false, reason: 'not-allowed' }; }
      console.error('[player] Falha ao iniciar reprodução:', err);
      showToast('Não foi possível iniciar a reprodução.');
      return { started: false, reason: 'failed' };
    });
}

// ─── LYR-01: LETRA SINCRONIZADA ───
function renderLyrics(meta) {
  const container = document.getElementById('lyricsContent');
  if (!container) return;
  const lyrics = Array.isArray(meta?.lyrics) ? meta.lyrics : [];
  if (!lyrics.length) {
    container.innerHTML = '<p class="lyrics-empty">Nenhuma letra cadastrada.</p>';
    return;
  }
  container.innerHTML = lyrics.map((line, i) =>
    `<button type="button" class="lyric-line" data-lyric-index="${i}" data-lyric-time="${Number(line?.time) || 0}">${esc(line?.text)}</button>`
  ).join('');
  syncLyricsHighlight();
}

// Destaca a linha da letra correspondente ao tempo atual do áudio.
// Letras sem timestamp (time=null → data-lyric-time=0) não são destacadas:
// sem marcação de tempo não há como saber qual linha toca em cada momento.
function syncLyricsHighlight() {
  const container = document.getElementById('lyricsContent');
  if (!container) return;
  const lines = container.querySelectorAll('.lyric-line');
  if (!lines.length) return;
  const lyrics = Array.isArray(currentTrackMeta?.lyrics) ? currentTrackMeta.lyrics : [];
  const hasTimestamps = lyrics.some((l) => (Number(l?.time) || 0) > 0);
  const t = currentAudio?.currentTime || 0;
  let active = -1;
  if (hasTimestamps) {
    for (let i = 0; i < lyrics.length && i < lines.length; i++) {
      if ((Number(lyrics[i]?.time) || 0) <= t) active = i;
      else break;
    }
  }
  lines.forEach((line, i) => line.classList.toggle('active', i === active));
  if (active >= 0 && lines[active].scrollIntoView) {
    try { lines[active].scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignora */ }
  }
}

// ─── AUDIO LISTENERS ───
function attachPlaybackListeners(a) {
  a.addEventListener('play', () => {
    if (a !== currentAudio) return;
    if (els.playIcon) els.playIcon.innerHTML = '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" fill="currentColor"/>';
    if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
    const radioPlayIcon = document.getElementById('radioPlayIcon');
    if (radioPlayIcon) radioPlayIcon.innerHTML = '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" fill="currentColor"/>';
    clearInterval(updateInterval);
    updateInterval = setInterval(() => { if (a !== currentAudio) return; updateProgressUI(); }, 250);
    syncMediaSessionState(); // MS-01: notificação vira "tocando" + posição
  });
  a.addEventListener('pause', () => {
    if (a !== currentAudio) return;
    if (els.playIcon) els.playIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
    if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    const radioPlayIcon = document.getElementById('radioPlayIcon');
    if (radioPlayIcon) radioPlayIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
    clearInterval(updateInterval);
    setBuffering(false);
    try { updateProgressUI(); } catch (e) { console.warn(e); }
    syncMediaSessionState(); // MS-01: notificação vira "pausado" + posição
  });
  a.addEventListener('loadedmetadata', () => { if (a === currentAudio) { if (els.duration) els.duration.textContent = formatTime(a.duration); updateProgressUI(); updatePositionState(); } });
  a.addEventListener('seeked', () => { if (a === currentAudio) { updateProgressUI(); updatePositionState(); try { syncLyricsHighlight(); } catch (e) { console.warn(e); } } }); // MS-01 + LYR-01
  a.addEventListener('ratechange', () => { if (a === currentAudio) updatePositionState(); }); // MS-01
  a.addEventListener('timeupdate', () => { // LYR-01: mantém a letra sincronizada com a reprodução
    if (a !== currentAudio) return;
    try { syncLyricsHighlight(); } catch (e) { console.warn(e); }
  });
  a.addEventListener('ended', () => { if (a === currentAudio) window.playerNext(true); });
  a.addEventListener('waiting', () => { if (a === currentAudio) setBuffering(true); });
  a.addEventListener('playing', () => { if (a === currentAudio) setBuffering(false); });
  a.addEventListener('canplay', () => { if (a === currentAudio) setBuffering(false); });
  a.addEventListener('stalled', () => { if (a === currentAudio) { console.warn('[player] Stream stalled'); setBuffering(true); } });
  a.addEventListener('error', () => {
    if (a !== currentAudio) return;
    const code = a.error?.code || 0;
    setBuffering(false);
    if (code === 2) { console.warn('[player] Erro de rede (transitório):', a.error); showToast('Conexão instável.'); return; }
    console.warn(`[player] Erro de mídia (code=${code}):`, a.error);
    showToast('Falha na reprodução.');
    if (els.playIcon) els.playIcon.innerHTML = '<path d="M8 5v14l11-7z" fill="currentColor"/>';
    if (els.miniPlayBtn) els.miniPlayBtn.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    clearInterval(updateInterval);
  });
}

// ─── FASE 1: PREPARE ───
async function prepareTrack(trackId, { contextHint, signal, allowAlbumFallback = true }) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  let createdAudio = null;
  // P-06 (auditoria 04/12/2026): em caso de falha, a meta já buscada é
  // anexada ao erro para que a UI mostre o título real em vez de ficar
  // presa em "Carregando faixa...".
  let trackMeta = null;
  try {
    const res = await fetch(`/api/public?track=${encodeURIComponent(trackId)}`, { signal });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (!res.ok) throw new Error('Falha de rede');
    const meta = await res.json();
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (!meta.ok || !isValidTrack(meta)) throw new Error(meta.error || 'Dados inválidos.');
    if (normalizeTrackId(meta.id) !== trackId) throw new Error('ID incompatível.');

    trackMeta = { ...meta, coverUrl: normalizeCoverUrl(meta.coverUrl) };
    // LYR-01 (05/12/2026): preserva a letra vinda da API no meta do player.
    // O spread acima já a copia; o guard explícito documenta o contrato e
    // mantém a letra caso o spread seja substituído por campos nomeados.
    if (Array.isArray(meta.lyrics)) trackMeta.lyrics = meta.lyrics;
    let playbackContext = null;

    if (contextHint && isValidPlaybackContext(contextHint)) {
      const ct = contextHint.tracks.find(t => String(t.id) === String(trackId));
      if (ct) {
        playbackContext = contextHint;
        trackMeta.coverUrl = normalizeCoverUrl(ct.coverUrl, trackMeta.coverUrl);
        if (ct.albumTitle) trackMeta.albumTitle = ct.albumTitle;
      } else console.warn('[player] contextHint não contém a faixa; buscando álbum.');
    } else if (contextHint) {
      console.warn('[player] contextHint inválido; ignorado.');
    }

    if (!playbackContext && allowAlbumFallback) {
      const albumId = normalizeTrackId(meta.albumId);
      if (albumId) {
        try {
          const ar = await fetch(`/api/public?album=${encodeURIComponent(albumId)}`, { signal });
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          if (ar.status === 404) throw new AlbumError('Álbum não encontrado.', 'not-found');
          else if (ar.status === 401 || ar.status === 403) throw new AlbumError('Acesso negado ao álbum.', 'auth');
          else if (ar.status === 429) throw new AlbumError('Muitas requisições. Tente novamente.', 'rate-limit');
          else if (ar.status >= 500) throw new AlbumError(`Servidor de álbum indisponível (HTTP ${ar.status}).`, 'server');
          else if (!ar.ok) throw new AlbumError(`Erro HTTP ${ar.status} no álbum.`, 'server');
          else {
            const ad = await ar.json();
            if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            if (!ad.ok) {
              const code = typeof ad.code === 'string' ? ad.code : '';
              if (code === 'ALBUM_NOT_FOUND') throw new AlbumError('Álbum não encontrado.', 'not-found');
              if (AUTH_ALBUM_CODES.has(code)) throw new AlbumError(ad.error || 'Acesso negado ao álbum.', 'auth');
              console.warn('[player] ok:false com código não reconhecido; fallback bloqueado:', ad);
              throw new AlbumError(ad.error || 'Álbum indisponível.', 'unknown');
            }
            if (!ad.album) throw new AlbumError('Álbum ausente na resposta.', 'integrity');
            if (normalizeTrackId(ad.album.id) !== albumId) throw new AlbumError('ID do álbum incompatível.', 'integrity');
            if (typeof ad.album.title !== 'string' || !ad.album.title.trim()) throw new AlbumError('Álbum sem título.', 'integrity');
            if (!Array.isArray(ad.tracks)) throw new AlbumError('Álbum sem lista de faixas.', 'integrity');
            const ac = normalizeCoverUrl(ad.album.coverUrl);
            const seen = new Set();
            const tracks = [];
            let invalid = 0;
            for (const t of ad.tracks) {
              if (!isValidTrack(t)) { invalid++; continue; }
              const tid = normalizeTrackId(t.id);
              if (seen.has(tid)) { invalid++; continue; }
              const tAlbumId = normalizeTrackId(t.albumId);
              if (tAlbumId !== albumId) { invalid++; continue; }
              seen.add(tid);
              tracks.push({ ...t, coverUrl: ac });
            }
            if (invalid > 0) throw new AlbumError(`Álbum contém ${invalid} faixa(s) inválida(s)/duplicada(s).`, 'integrity');
            if (!tracks.some(t => String(t.id) === trackId)) throw new AlbumError('Faixa ausente no álbum retornado.', 'integrity');
            trackMeta.coverUrl = ac;
            playbackContext = { type: 'album', id: ad.album.id, name: ad.album.title, coverUrl: ac, tracks };
          }
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          if (e.name === 'AlbumError') throw e;
          console.warn('[player] Falha de comunicação ao buscar álbum:', e.message);
          throw new AlbumError(`Falha ao buscar álbum: ${e.message || 'erro de rede'}`, 'network');
        }
      }
    }

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    createdAudio = new Audio();
    createdAudio.preload = 'auto';

    let failAudioReady = null;
    const audioReady = new Promise((resolve, reject) => {
      let done = false;
      let tid = null;
      const cleanup = () => {
        if (done) return false;
        done = true;
        if (tid) clearTimeout(tid);
        createdAudio.removeEventListener('canplay', onCanPlay);
        createdAudio.removeEventListener('error', onError);
        if (signal) signal.removeEventListener('abort', onAbort);
        return true;
      };
      const succeed = () => { if (cleanup()) resolve(); };
      const fail = (error) => { if (cleanup()) reject(error); };
      const onCanPlay = () => succeed();
      const onError = () => fail(new Error('Falha ao carregar áudio.'));
      const onAbort = () => fail(new DOMException('Aborted', 'AbortError'));
      failAudioReady = fail;
      createdAudio.addEventListener('canplay', onCanPlay);
      createdAudio.addEventListener('error', onError);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      tid = setTimeout(() => fail(new Error('Timeout ao carregar áudio.')), AUDIO_PREPARE_TIMEOUT_MS);
    });

    try {
      createdAudio.src = `/api/stream?trackId=${encodeURIComponent(trackId)}&t=${Date.now()}`;
      createdAudio.load();
    } catch (loadErr) {
      if (failAudioReady) { failAudioReady(loadErr); try { await audioReady; } catch {} }
      throw loadErr;
    }

    await audioReady;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return { audio: createdAudio, trackId, trackMeta, playbackContext };
  } catch (e) {
    if (createdAudio) safeDisposeAudio(createdAudio);
    if (trackMeta) e.trackMeta = trackMeta;
    throw e;
  }
}

// ─── FASE 2: COMMIT ───
async function commitTrack(prepared, autoplay, operationId, navigationToken, restoreId, ownerToken) {
  const isCurrentOp = () =>
    operationId === commitRequestId &&
    isPlaybackOwner(operationId, ownerToken) &&
    (navigationToken === null || navigationToken === navigationRequestId);

  if (!isCurrentOp()) {
    if (prepared?.audio) safeDisposeAudio(prepared.audio);
    return { committed: false, playbackStarted: false, reason: 'superseded' };
  }

  const snapshot = {
    audio: currentAudio,
    trackId: currentTrackId,
    trackMeta: currentTrackMeta,
    playbackContext: currentPlaybackContext,
    wasPaused: currentAudio ? currentAudio.paused : true,
    currentTime: currentAudio && Number.isFinite(currentAudio.currentTime) ? currentAudio.currentTime : 0,
    released: false
  };
  registerSnapshot(snapshot);

  let stateSwapped = false;
  try {
    if (snapshot.audio) { try { snapshot.audio.pause(); } catch {} }

    currentAudio = prepared.audio;
    currentTrackId = prepared.trackId;
    currentTrackMeta = prepared.trackMeta;
    currentPlaybackContext = prepared.playbackContext || {
      type: 'single', id: prepared.trackId, name: prepared.trackMeta.title,
      coverUrl: prepared.trackMeta.coverUrl, tracks: [prepared.trackMeta]
    };
    stateSwapped = true;

    try { attachPlaybackListeners(currentAudio); } catch (e) { console.warn(e); }
    try { setBuffering(false); } catch (e) { console.warn(e); }
    try { updatePlayerUI(currentTrackMeta); } catch (e) { console.warn(e); }
    try { renderLyrics(currentTrackMeta); } catch (e) { console.warn(e); } // LYR-01: renderiza a letra da faixa
    try { resetProgressUI(); } catch (e) { console.warn(e); }
    try { renderCurrentCatalog(prepared.trackId); } catch (e) { console.warn(e); }
    // O mini-player aparece no ato quando a reprodução começa fora da aba player
    // (ex.: rádio) — antes ele só era exibido ao trocar de aba.
    if (els.miniPlayer && currentTrackId) {
      const activeTab = document.querySelector('.mobile-tab.active')?.dataset.tab;
      els.miniPlayer.style.display = activeTab && activeTab !== 'player' ? 'flex' : 'none';
    }

    if (!autoplay) {
      releaseAndDisposeSnapshot(snapshot);
      return { committed: true, playbackStarted: false, reason: 'no-autoplay' };
    }

    manualPauseOperationId = 0;
    const playResult = await attemptPlay(currentAudio);

    if (!isCurrentOp()) {
      const opCurrent = operationId === commitRequestId && isPlaybackOwner(operationId, ownerToken);
      const ownsAudio = currentAudio === prepared.audio;
      if (opCurrent && ownsAudio) {
        const invalidated = prepared.audio;
        const rb = await restorePlaybackSnapshot(snapshot, operationId, restoreId, ownerToken);
        safeDisposeAudio(invalidated);
        return { committed: false, playbackStarted: false, reason: rb.restored ? 'nav-invalidated' : 'nav-invalidated-restore-revoked' };
      }
      safeDisposeAudio(prepared.audio);
      releaseAndDisposeSnapshot(snapshot);
      return { committed: false, playbackStarted: false, reason: 'superseded-commit' };
    }

    if (!playResult.started && manualPauseOperationId === operationId) {
      releaseAndDisposeSnapshot(snapshot);
      return { committed: true, playbackStarted: false, reason: 'manual-pause' };
    }

    if (!playResult.started && playResult.reason !== 'not-allowed') {
      const failedAudio = currentAudio;
      const rb = await restorePlaybackSnapshot(snapshot, operationId, restoreId, ownerToken);
      safeDisposeAudio(failedAudio);
      return { committed: false, playbackStarted: false, reason: rb.restored ? playResult.reason : 'rollback-revoked' };
    }

    releaseAndDisposeSnapshot(snapshot);
    return { committed: true, playbackStarted: playResult.started, reason: playResult.reason };
  } catch (err) {
    if (stateSwapped && operationId === commitRequestId && isPlaybackOwner(operationId, ownerToken) && currentAudio === prepared.audio) {
      try {
        const rb = await restorePlaybackSnapshot(snapshot, operationId, restoreId, ownerToken);
        if (!rb.restored) console.warn('[player] Rollback revogado:', rb.reason);
      } catch (restoreErr) {
        console.error('[player] Falha no rollback:', restoreErr);
      } finally {
        safeDisposeAudio(prepared.audio);
      }
    } else {
      try { releaseAndDisposeSnapshot(snapshot); } catch (e) { console.warn(e); }
      safeDisposeAudio(prepared.audio);
    }
    throw err;
  }
}

// ─── ORQUESTRADOR INTERNO ───
async function playTrackInternal(trackId, { contextHint = null, allowAlbumFallback = true, navigationToken = null } = {}) {
  trackId = normalizeTrackId(trackId);
  if (!trackId) return { committed: false, playbackStarted: false, reason: 'invalid-id' };

  const operationId = ++commitRequestId;
  const reqId = ++playbackRequestId;
  const restoreId = ++activeRestoreId;
  const ownerToken = takePlaybackOwnership(operationId);
  const ctrl = createPlaybackRequest();

  let prepared = null;
  try {
    prepared = await prepareTrack(trackId, { contextHint, signal: ctrl.signal, allowAlbumFallback });
  } catch (err) {
    if (err.name === 'AbortError') return { committed: false, playbackStarted: false, reason: 'aborted' };
    if (operationId !== commitRequestId || !isPlaybackOwner(operationId, ownerToken) || reqId !== playbackRequestId) return { committed: false, playbackStarted: false, reason: 'superseded' };

    if (err.name === 'AlbumError') {
      if (NON_FALLBACK_ALBUM_REASONS.has(err.reason)) { showPlayerLoadError(err); showToast(err.message); return { committed: false, playbackStarted: false, reason: 'album-' + err.reason }; }
      showToast(`${err.message} Tocando faixa individual.`);
      try {
        prepared = await prepareTrack(trackId, { contextHint: null, signal: ctrl.signal, allowAlbumFallback: false });
      } catch (retryErr) {
        if (retryErr.name === 'AbortError') return { committed: false, playbackStarted: false, reason: 'aborted' };
        if (operationId !== commitRequestId || !isPlaybackOwner(operationId, ownerToken) || reqId !== playbackRequestId) return { committed: false, playbackStarted: false, reason: 'superseded' };
        console.error('[player] Retry single falhou:', retryErr);
        showPlayerLoadError(retryErr);
        showToast('Não foi possível carregar a faixa.');
        return { committed: false, playbackStarted: false, reason: 'prepare-failed' };
      }
    } else {
      if (operationId !== commitRequestId || !isPlaybackOwner(operationId, ownerToken) || reqId !== playbackRequestId) {
        return { committed: false, playbackStarted: false, reason: 'superseded' };
      }
      console.error('[player] Falha na preparação:', err);
      showPlayerLoadError(err);
      showToast(err.message || 'Não foi possível preparar a faixa.');
      return { committed: false, playbackStarted: false, reason: 'prepare-failed' };
    }
  }

  if (operationId !== commitRequestId || !isPlaybackOwner(operationId, ownerToken) || reqId !== playbackRequestId) {
    if (prepared?.audio) safeDisposeAudio(prepared.audio);
    return { committed: false, playbackStarted: false, reason: 'superseded' };
  }
  if (navigationToken !== null && navigationToken !== navigationRequestId) {
    if (prepared?.audio) safeDisposeAudio(prepared.audio);
    return { committed: false, playbackStarted: false, reason: 'nav-superseded' };
  }

  let result;
  try {
    result = await commitTrack(prepared, true, operationId, navigationToken, restoreId, ownerToken);
  } catch (commitErr) {
    console.error('[player] Commit falhou (tratado):', commitErr);
    return { committed: false, playbackStarted: false, reason: 'commit-failed' };
  }

  if (operationId !== commitRequestId || !isPlaybackOwner(operationId, ownerToken) || reqId !== playbackRequestId) {
    return { committed: false, playbackStarted: false, reason: 'superseded' };
  }
  if (result.committed && currentTrackId === trackId) {
    try { history.replaceState(null, '', `/player.html?id=${encodeURIComponent(trackId)}`); }
    catch (e) { console.warn(e); }
  }
  return result;
}

async function playTrack(trackId, options = {}) {
  try { return await playTrackInternal(trackId, options); }
  catch (err) {
    console.error('[player] Falha inesperada em playTrack:', err);
    return { committed: false, playbackStarted: false, reason: 'unexpected-error' };
  }
}

// ─── CONTROLES PÚBLICOS ───
window.playerPlay = () => requestTogglePlay();

window.tocarMusicaDaLista = async (id, mode = 'user') => {
  id = normalizeTrackId(id);
  if (!id) return false;
  const navId = ++navigationRequestId;
  const inCatalog = selectedCatalogContext?.tracks?.some(t => String(t.id) === id);
  const contextHint = inCatalog ? selectedCatalogContext : null;
  const ctxBeforeKey = contextKey(currentPlaybackContext);
  const result = await playTrack(id, { contextHint, navigationToken: navId });
  if (!shouldAdvanceQueue(result)) return false;
  const ctxAfterKey = contextKey(currentPlaybackContext);
  const contextChanged = ctxBeforeKey !== ctxAfterKey;
  if (mode === 'user' || contextChanged) initShuffleState(currentPlaybackContext, id);
  // O usuário escolheu algo no catálogo: sai do modo rádio.
  if (currentPlaybackContext?.type !== 'radio' && radioIsActive()) {
    setRadioMode(false);
    radioTrackTotal = 0;
    renderRadioTab('idle');
  }
  return true;
};

window.playerNext = async (isAuto = false) => {
  if (!currentPlaybackContext?.tracks || currentPlaybackContext.tracks.length === 0) return;
  if (isAuto && repeatMode === 'one') {
    if (currentAudio) { currentAudio.currentTime = 0; attemptPlay(currentAudio); }
    return;
  }
  if (currentPlaybackContext.tracks.length === 1) {
    if (repeatMode === 'all' || !isAuto) {
      if (currentAudio) { currentAudio.currentTime = 0; attemptPlay(currentAudio); }
    }
    return;
  }

  if (shuffleEnabled) {
    if (!shuffleQueueMatchesContext()) initShuffleState(currentPlaybackContext, currentTrackId);
    if (!isAuto && shuffleHistoryIndex < shuffleHistory.length - 1) {
      const queueVersion = shuffleQueueVersion;
      const ti = shuffleHistoryIndex + 1;
      const tid = shuffleHistory[ti];
      const navId = ++navigationRequestId;
      const result = await playTrack(String(tid), { contextHint: currentPlaybackContext, navigationToken: navId });
      if (navId !== navigationRequestId) return;
      if (shouldAdvanceQueue(result) && shuffleQueueMatchesContext(queueVersion)) shuffleHistoryIndex = ti;
      return;
    }
    if (shuffleHistoryIndex < shuffleHistory.length - 1) {
      shuffleHistory = shuffleHistory.slice(0, shuffleHistoryIndex + 1);
    }
    if (shuffleQueue.length === 0) {
      if (repeatMode === 'all' || !isAuto) {
        shuffleQueue = generateShuffleQueue(currentPlaybackContext.tracks, currentTrackId);
        ++shuffleQueueVersion;
      } else {
        if (currentAudio) currentAudio.pause();
        return;
      }
    }
    const queueVersion = shuffleQueueVersion;
    if (shuffleQueue.length > 0) {
      const ni = shuffleQueue[0];
      const nt = currentPlaybackContext.tracks[ni];
      if (!nt) { shuffleQueue.shift(); ++shuffleQueueVersion; return; }
      const navId = ++navigationRequestId;
      const result = await playTrack(String(nt.id), { contextHint: currentPlaybackContext, navigationToken: navId });
      if (navId !== navigationRequestId) return;
      if (shouldAdvanceQueue(result) && shuffleQueueMatchesContext(queueVersion)) {
        shuffleQueue.shift();
        shuffleHistory.push(String(nt.id));
        shuffleHistoryIndex = shuffleHistory.length - 1;
        if (shuffleHistory.length > MAX_SHUFFLE_HISTORY) { shuffleHistory.shift(); shuffleHistoryIndex--; }
      }
    }
    return;
  }

  const tracks = currentPlaybackContext.tracks;
  const ci = tracks.findIndex(t => String(t.id) === String(currentTrackId));
  if (ci === -1) { if (currentAudio) currentAudio.pause(); return; }
  let ni = ci + 1;
  if (ni >= tracks.length) {
    if (repeatMode === 'all' || !isAuto) ni = 0;
    else { if (currentAudio) currentAudio.pause(); return; }
  }
  const navId = ++navigationRequestId;
  await playTrack(String(tracks[ni].id), { contextHint: currentPlaybackContext, navigationToken: navId });
};

window.playerPrev = async () => {
  if (currentAudio && Number.isFinite(currentAudio.currentTime) && currentAudio.currentTime > 3) {
    currentAudio.currentTime = 0;
    return;
  }
  if (!currentPlaybackContext?.tracks || currentPlaybackContext.tracks.length === 0) return;

  if (shuffleEnabled) {
    if (!shuffleQueueMatchesContext()) initShuffleState(currentPlaybackContext, currentTrackId);
    const queueVersion = shuffleQueueVersion;
    if (shuffleHistoryIndex > 0) {
      const ti = shuffleHistoryIndex - 1;
      const tid = shuffleHistory[ti];
      const navId = ++navigationRequestId;
      const result = await playTrack(String(tid), { contextHint: currentPlaybackContext, navigationToken: navId });
      if (navId !== navigationRequestId) return;
      if (shouldAdvanceQueue(result) && shuffleQueueMatchesContext(queueVersion)) shuffleHistoryIndex = ti;
    }
    return;
  }

  const tracks = currentPlaybackContext.tracks;
  const ci = tracks.findIndex(t => String(t.id) === String(currentTrackId));
  if (ci === -1) return;
  const pi = (ci - 1 + tracks.length) % tracks.length;
  const navId = ++navigationRequestId;
  await playTrack(String(tracks[pi].id), { contextHint: currentPlaybackContext, navigationToken: navId });
};

// ─── SHUFFLE / REPEAT ───
window.toggleShuffle = () => {
  shuffleEnabled = !shuffleEnabled;
  if (shuffleEnabled && currentPlaybackContext) initShuffleState(currentPlaybackContext, currentTrackId);
  else { shuffleQueue = []; shuffleHistory = []; shuffleHistoryIndex = -1; shuffleQueueContextKey = null; ++shuffleQueueVersion; }
  syncShuffleRepeatButtons();
  showToast(shuffleEnabled ? 'Aleatório ativado' : 'Aleatório desativado');
};
window.toggleRepeat = () => {
  if (repeatMode === 'off') repeatMode = 'all';
  else if (repeatMode === 'all') repeatMode = 'one';
  else repeatMode = 'off';
  syncShuffleRepeatButtons();
  showToast(`Repetição: ${repeatMode === 'off' ? 'Desligada' : repeatMode === 'all' ? 'Álbum' : 'Música'}`);
};

function syncShuffleRepeatButtons() {
  const sh = els.shuffleBtn || document.getElementById('shuffleBtn');
  const rp = els.repeatBtn || document.getElementById('repeatBtn');
  if (sh) { sh.style.color = shuffleEnabled ? 'var(--green)' : 'var(--text-dim)'; sh.setAttribute('aria-pressed', shuffleEnabled ? 'true' : 'false'); }
  if (rp) { rp.style.color = repeatMode !== 'off' ? 'var(--green)' : 'var(--text-dim)'; rp.setAttribute('aria-pressed', repeatMode !== 'off' ? 'true' : 'false'); }
  syncRadioControls();
}

// ─── RÁDIO (aba dedicada) ───
// A rádio é um modo sobre o motor do player: o contexto de reprodução
// passa a ser a discografia inteira com shuffle ligado e repeat 'all' —
// a fila embaralhada recomeça sozinha e nunca para. Os controles da aba
// espelham os da aba player (mesmo áudio, mesmos next/prev).
const RADIO_ACTIVE_KEY = 'radio_active';
let radioActive = false;
let radioPlanCache = null; // 'premium' | 'free' | null
let radioTrackTotal = 0;
let radioStarting = false;

function radioIsActive() {
  if (radioActive) return true;
  try { return sessionStorage.getItem(RADIO_ACTIVE_KEY) === 'true'; } catch { return false; }
}
function setRadioMode(on) {
  radioActive = Boolean(on);
  try {
    if (on) sessionStorage.setItem(RADIO_ACTIVE_KEY, 'true');
    else sessionStorage.removeItem(RADIO_ACTIVE_KEY);
  } catch {}
}
function fetchRadioPlan() {
  if (radioPlanCache) return Promise.resolve(radioPlanCache);
  return fetch('/api/auth?action=me', { credentials: 'include' })
    .then(r => r.json())
    .then(j => {
      const p = String(j?.plan || '').trim().toLowerCase();
      radioPlanCache = (j?.ok && (p === 'premium' || p === 'anual')) ? 'premium' : 'free';
      return radioPlanCache;
    })
    .catch(() => null);
}
async function buildRadioTracks() {
  const ctrl = createCatalogRequest();
  const res = await fetch('/api/public', { signal: ctrl.signal });
  if (!res.ok) throw new Error('Não foi possível carregar a discografia.');
  const data = await res.json();
  if (!data?.ok || !Array.isArray(data.albums)) throw new Error('Discografia indisponível.');
  const map = new Map();
  // A API não projeta capa por faixa (só por álbum), então cada faixa recebe
  // a capa do SEU álbum de origem — o mesmo padrão usado nas playlists.
  data.albums.forEach(al => (Array.isArray(al?.tracks) ? al.tracks : []).forEach(t => {
    const id = normalizeTrackId(t?.id);
    if (id && !map.has(id)) map.set(id, { ...t, coverUrl: normalizeCoverUrl(al.coverUrl, '') });
  }));
  return Array.from(map.values());
}
function syncRadioControls() {
  const sh = document.getElementById('radioShuffleBtn');
  const rp = document.getElementById('radioRepeatBtn');
  if (sh) { sh.style.color = shuffleEnabled ? 'var(--green)' : 'var(--text-dim)'; sh.setAttribute('aria-pressed', shuffleEnabled ? 'true' : 'false'); }
  if (rp) { rp.style.color = repeatMode !== 'off' ? 'var(--green)' : 'var(--text-dim)'; rp.setAttribute('aria-pressed', repeatMode !== 'off' ? 'true' : 'false'); }
}
function renderRadioTab(state) {
  const section = document.getElementById('tab-radio');
  const actions = document.getElementById('radioTabActions');
  const info = document.getElementById('radioQueueInfo');
  if (!section || !actions) return;
  if (!actions.dataset.bound) {
    actions.dataset.bound = '1';
    actions.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.id === 'radioStartBtn' || btn.id === 'radioRestartBtn') startRadio();
      else if (btn.id === 'radioStopBtn') stopRadio();
    });
  }
  section.classList.toggle('is-radio-idle', state ? state !== 'active' && state !== 'loading' : !radioIsActive());
  if (state === 'premium') {
    actions.innerHTML = '<p class="radio-premium-msg">A Rádio Joseph Matthos é exclusiva para assinantes Premium.<br><a href="/#planos">Ver planos</a></p>';
    if (info) info.textContent = '';
    return;
  }
  if (state === 'loading') {
    actions.innerHTML = '<button class="radio-tab-btn" type="button" disabled>Montando a rádio…</button>';
    if (info) info.textContent = 'Embaralhando toda a discografia…';
    return;
  }
  if (state ? state === 'active' : radioIsActive()) {
    actions.innerHTML =
      '<button class="radio-tab-btn" type="button" id="radioRestartBtn"><span aria-hidden="true">↻</span> Reiniciar</button>' +
      '<button class="radio-tab-btn radio-tab-btn--danger" type="button" id="radioStopBtn"><span aria-hidden="true">⏹</span> Encerrar rádio</button>';
    if (info) info.textContent = radioTrackTotal
      ? `Rádio ativa — ${radioTrackTotal} faixas na fila. Ao terminar, recomeça do início, sem parar.`
      : 'Rádio ativa — a fila embaralhada continua até você encerrar.';
  } else {
    actions.innerHTML = '<button class="radio-tab-btn radio-tab-btn--start" type="button" id="radioStartBtn"><span aria-hidden="true">▶</span> Iniciar rádio</button>';
    if (info) info.textContent = 'A rádio toca toda a discografia embaralhada e recomeça sem parar.';
  }
  syncRadioControls();
}
async function startRadio() {
  if (radioStarting) return;
  radioStarting = true;
  try {
    renderRadioTab('loading');
    const plan = await fetchRadioPlan();
    if (plan === 'free') { setRadioMode(false); renderRadioTab('premium'); return; }
    if (plan !== 'premium') { renderRadioTab('idle'); return; } // /me falhou: permite tentar de novo
    const tracks = await buildRadioTracks();
    if (!tracks.length) { showToast('Nenhuma faixa publicada disponível.'); renderRadioTab('idle'); return; }
    radioTrackTotal = tracks.length;
    const radioContext = { type: 'radio', id: 'radio-jm', name: 'Rádio Joseph Matthos', tracks };
    const first = tracks[Math.floor(Math.random() * tracks.length)];
    const navId = ++navigationRequestId;
    setRadioMode(true);
    const result = await playTrack(String(first.id), { contextHint: radioContext, navigationToken: navId });
    if (!result.committed) { setRadioMode(false); radioTrackTotal = 0; renderRadioTab('idle'); return; }
    shuffleEnabled = true;
    repeatMode = 'all';
    initShuffleState(radioContext, currentTrackId);
    syncShuffleRepeatButtons();
    renderRadioTab('active');
    showToast('📻 Rádio iniciada — toda a discografia, sem parar.');
  } catch (err) {
    if (err?.name === 'AbortError') { renderRadioTab('idle'); return; }
    console.error('[radio] Falha ao iniciar:', err);
    showToast(err.message || 'Não foi possível iniciar a rádio.');
    renderRadioTab('idle');
  } finally {
    radioStarting = false;
  }
}
function stopRadio() {
  setRadioMode(false);
  radioTrackTotal = 0;
  if (currentAudio) { try { currentAudio.pause(); } catch {} }
  renderRadioTab('idle');
  showToast('Rádio encerrada.');
}


// ═════════════════════════════════════════════════════════════
// CHECKOUT DENTRO DO PLAYER — Alugar e Assinar
// ------------------------------------------------------------
// Antes estes botões apenas redirecionavam para o index
// ('/?rent=...' e '/#planos'); agora abrem os modais aqui mesmo.
// O checkout usa a mesma API do site: POST /api/payments
// (?type=rental | ?type=subscription). Se o usuário não estiver
// logado, aí sim redirecionamos ao index para o login
// ('/?rent=<id>' ou '/#planos' — ambos tratados pelo site.js).
// ═════════════════════════════════════════════════════════════

let _playerCatalog = null;
let _playerCatalogAt = 0;
let _rentState = { kind: 'track', planId: null, track: null, plans: { track: [], album: [] }, inFlight: false };
let _subInFlight = false;

async function getPlayerCatalog() {
  const now = Date.now();
  if (_playerCatalog && now - _playerCatalogAt < 60000) return _playerCatalog;
  const res = await fetch('/api/public');
  if (!res.ok) throw new Error('Falha ao carregar catálogo.');
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Catálogo indisponível.');
  _playerCatalog = data;
  _playerCatalogAt = now;
  return data;
}

async function getPlayerUser() {
  try {
    const res = await fetch('/api/auth?action=me', { credentials: 'include', cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.ok && data.user ? data.user : null;
  } catch { return null; }
}

function openPlayerModalOverlay(el) {
  if (!el) return;
  el.style.zIndex = '900';
  el.classList.add('open');
  el.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
}
function closePlayerModalOverlay(el) {
  if (!el) return;
  el.classList.remove('open');
  el.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
}
function closeAllPlayerModals() {
  closePlayerModalOverlay(document.getElementById('rentModalPlayer'));
  closePlayerModalOverlay(document.getElementById('plansModalPlayer'));
}

function formatBRL(value) {
  const v = Number(value);
  if (!Number.isFinite(v)) return 'R$ 0,00';
  try { return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  catch { return `R$ ${v.toFixed(2).replace('.', ',')}`; }
}

function planKindFromName(name, planId) {
  const n = String(name || '').toLowerCase();
  if (n.includes('anual') || n.includes('annual') || n.includes('ano')) return 'anual';
  if (n.includes('mensal') || n.includes('monthly') || n.includes('mês') || n.includes('mes') || n.includes('premium') || n.includes('pro')) return 'premium';
  return planId === 'premium' || planId === 'anual' ? planId : null;
}

// M-1 (auditoria 03/12/2026): replica a idempotência do site.js — uma chave
// por tentativa (fingerprint usuário+item+plano, TTL 15 min em sessionStorage)
// evita criar um SEGUNDO pedido PENDING quando o fetch falha e o usuário
// reenvia o clique.
function getCheckoutAttemptKeyPlayer(scope, fingerprint) {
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

function clearCheckoutAttemptKeyPlayer(scope, fingerprint) {
  try { sessionStorage.removeItem(`jm:checkout:${scope}:${fingerprint}`); } catch {}
}

function buildPriceMapFromCatalog(catalog) {
  const priceById = {};
  const plans = Array.isArray(catalog?.plans) ? catalog.plans : [];
  for (const p of plans) {
    if (!p || !p.id) continue;
    priceById[p.id] = {
      ...p,
      kind: planKindFromName(p.name, p.id),
      priceCents: Number(p.priceCents) || 0,
      available: p.available !== false && (Number(p.priceCents) || 0) > 0
    };
  }
  return priceById;
}

// ── MODAL DE PLANOS (botão "Assinar" do header) ──
async function openPlansModalPlayer() {
  const overlay = document.getElementById('plansModalPlayer');
  const grid = document.getElementById('plansGridPlayer');
  const note = document.getElementById('plansModalPlayerNote');
  if (!overlay || !grid) {
    // Fallback raro: markup ausente → comportamento antigo (site trata #planos).
    try { window.location.href = '/#planos'; } catch {}
    return;
  }
  openPlayerModalOverlay(overlay);
  grid.innerHTML = '<p style="text-align:center;color:var(--text-dim);padding:2rem;">Carregando planos…</p>';
  if (note) note.style.display = 'none';
  let user = null;
  let catalog = null;
  try {
    [user, catalog] = await Promise.all([getPlayerUser(), getPlayerCatalog()]);
  } catch (err) {
    if (overlay.classList.contains('open')) {
      grid.innerHTML = `<p style="text-align:center;color:var(--danger);padding:1.5rem;">${esc(err.message || 'Erro ao carregar planos.')}</p>`;
    }
    return;
  }
  if (!overlay.classList.contains('open')) return; // usuário fechou enquanto carregava
  if (note) note.style.display = user ? 'none' : 'block';
  const priceById = buildPriceMapFromCatalog(catalog);
  const cardDefs = (catalog.content && catalog.content.planos && Array.isArray(catalog.content.planos.plans))
    ? catalog.content.planos.plans
    : [];
  renderPlansGridPlayer(grid, cardDefs, priceById, user);
}

function renderPlansGridPlayer(grid, cardDefs, priceById, user) {
  const userPlan = (user && user.plan) || 'free';
  const userIsPremium = ['premium', 'anual'].includes(userPlan);
  if (!cardDefs.length) {
    const entries = Object.entries(priceById);
    if (!entries.length) {
      grid.innerHTML = '<p style="text-align:center;color:var(--text-dim);padding:1.5rem;">Planos temporariamente indisponíveis.</p>';
      return;
    }
    cardDefs = entries.map(([id, p]) => ({
      id,
      name: p.name || (p.kind === 'anual' ? 'Premium Anual' : 'Premium Mensal'),
      desc: 'Acesso ilimitado a toda a discografia.',
      features: [],
      featured: false
    }));
  }
  grid.innerHTML = cardDefs.map((def) => {
    if (!def || !def.id) return '';
    let info = priceById[def.id];
    if (!info && (def.id === 'premium' || def.id === 'anual')) {
      const foundId = Object.keys(priceById).find((id) => priceById[id].kind === def.id);
      if (foundId) info = priceById[foundId];
    }
    info = info || {};
    const planKind = info.kind || (def.id === 'premium' || def.id === 'anual' ? def.id : null);
    // M-6 (auditoria 03/12/2026): a API devolve intervalUnit — o campo
    // "interval" não existe; sem isso, planos com nome neutro ficavam sem
    // sufixo "/mês"/"/ano".
    const intervalUnit = info.intervalUnit || info.interval;
    const kindFromInterval = intervalUnit === 'month' ? 'premium' : intervalUnit === 'year' ? 'anual' : null;
    const planKindResolved = planKind || kindFromInterval;
    const isPaid = planKindResolved === 'premium' || planKindResolved === 'anual' || def.id === 'premium' || def.id === 'anual';
    const cents = Number(info.priceCents) || 0;
    const available = info.id ? (info.available !== false && cents > 0) : !isPaid;
    const priceText = cents > 0 ? formatBRL(cents / 100) : 'R$ 0';
    const suffix = planKindResolved === 'premium' || intervalUnit === 'month' ? '/mês' : planKindResolved === 'anual' || intervalUnit === 'year' ? '/ano' : '';
    const isCurrent = !!user && (userPlan === def.id || (!!planKind && userPlan === planKind));
    const features = Array.isArray(def.features) ? def.features : [];
    let cta = def.cta || (isPaid ? 'Assinar' : 'Começar grátis');
    let disabled = !!def.disabled || !available;
    let mode = isPaid ? 'subscribe' : 'free';
    let pid = def.id;
    if (isCurrent) { cta = 'Plano atual'; disabled = true; mode = 'none'; pid = ''; }
    else if (userIsPremium && isPaid) { cta = 'Mudar para este plano'; }
    else if (isPaid && !available) { cta = 'Pagamento indisponível'; }
    const btnCls = def.featured ? 'btn btn-primary btn-block' : 'btn btn-outline btn-block';
    const btn = disabled
      ? `<button class="${btnCls}" type="button" disabled style="opacity:0.6;cursor:default;">${esc(cta)}</button>`
      : `<button class="${btnCls}" type="button" data-player-plan="${esc(pid)}" data-player-plan-mode="${mode}">${esc(cta)}</button>`;
    return `<div class="plan-card ${def.featured ? 'featured' : ''} ${isCurrent ? 'is-current' : ''}">
      ${def.badge ? `<div class="plan-badge">${esc(def.badge)}</div>` : ''}
      <div class="plan-name">${esc(def.name)}</div>
      <div class="plan-price">${esc(priceText)}<small>${esc(suffix)}</small></div>
      <p class="plan-desc">${esc(def.desc || '')}</p>
      ${features.length ? `<ul class="plan-features">${features.map((f) => `<li class="${f && f.ok === false ? 'no' : ''}">${esc(f && f.text ? f.text : f)}</li>`).join('')}</ul>` : ''}
      ${btn}
    </div>`;
  }).join('');
  grid.querySelectorAll('[data-player-plan]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.playerPlanMode;
      const pid = btn.dataset.playerPlan;
      if (mode === 'free') {
        // Cadastro/login acontecem no site; lá mesmo o modal de planos abre.
        showToast('Crie sua conta no site — abrindo…');
        try { window.location.href = '/#planos'; } catch {}
        return;
      }
      subscribeFromPlayer(pid);
    });
  });
}

async function subscribeFromPlayer(planId) {
  if (_subInFlight) return;
  const user = await getPlayerUser();
  if (!user) {
    showToast('Entre na sua conta para assinar.');
    try { window.location.href = '/#planos'; } catch {}
    return;
  }
  let backendPlanId = planId;
  let planInfo = null;
  try {
    const catalog = await getPlayerCatalog();
    const plans = Array.isArray(catalog.plans) ? catalog.plans : [];
    planInfo = plans.find((p) => p && p.id === planId) || null;
    if (!planInfo && (planId === 'premium' || planId === 'anual')) {
      const found = plans.find((p) => p && planKindFromName(p.name, p.id) === planId);
      if (found) { backendPlanId = found.id; planInfo = found; }
    }
  } catch {}
  if (planInfo && planInfo.available === false) { showToast('Pagamento indisponível para este plano.'); return; }
  const planKind = planInfo ? planKindFromName(planInfo.name, planInfo.id) : (planId === 'premium' || planId === 'anual' ? planId : null);
  if (user.plan === backendPlanId || (planKind && user.plan === planKind)) { showToast('Você já tem uma assinatura ativa.'); return; }
  // M-1: chave de idempotência por tentativa (usuário+plano).
  const subFingerprint = `${user.id || user.email || 'user'}:${backendPlanId}`;
  const idempotencyKey = getCheckoutAttemptKeyPlayer('subscription', subFingerprint);
  _subInFlight = true;
  try {
    showToast('Abrindo checkout seguro…');
    const res = await fetch('/api/payments?type=subscription', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: backendPlanId, idempotencyKey })
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) {
      showToast('Sua sessão expirou — entre na conta para assinar.');
      try { window.location.href = '/#planos'; } catch {}
      return;
    }
    if (res.status === 409) { showToast((data && data.error) || 'Você já tem uma assinatura ativa.'); return; }
    if (!res.ok || !data || !data.ok || !data.checkoutUrl) {
      if (!['CHECKOUT_IN_PROGRESS', 'IDEMPOTENCY_CONFLICT'].includes(data && data.code)) {
        clearCheckoutAttemptKeyPlayer('subscription', subFingerprint);
      }
      showToast((data && data.error) || 'Pagamento indisponível.');
      return;
    }
    window.location.assign(data.checkoutUrl);
  } catch (err) {
    console.error('[player] subscribe:', err);
    // Mantém a chave em falha de rede: a próxima tentativa pode recuperar
    // o checkout caso o servidor tenha concluído a criação.
    showToast('Gateway de pagamento indisponível.');
  } finally {
    _subInFlight = false;
  }
}

// Botão "Assinar" do header (player.html chama via onclick).
window.abrirModalAssinatura = () => {
  try { openPlansModalPlayer(); }
  catch (e) {
    console.warn('[player] Falha ao abrir planos:', e);
    try { window.location.href = '/#planos'; } catch {}
  }
};

// ── MODAL DE ALUGUEL (menu ⋮ → "Alugar Faixa") ──
async function openRentModalForTrack(trackOrId) {
  const trackId = normalizeTrackId(typeof trackOrId === 'object' && trackOrId !== null ? trackOrId.id : trackOrId);
  if (!trackId) { showToast('Selecione uma faixa para alugar.'); return; }
  const overlay = document.getElementById('rentModalPlayer');
  if (!overlay) {
    // Fallback raro: markup ausente → deep-link tratado pelo site.js.
    try { window.location.href = `/?rent=${encodeURIComponent(trackId)}`; } catch {}
    return;
  }
  openPlayerModalOverlay(overlay);
  const errEl = document.getElementById('rentErrorPlayer');
  if (errEl) errEl.textContent = '';
  const optionsEl = document.getElementById('rentOptionsPlayer');
  if (optionsEl) optionsEl.innerHTML = '<p style="text-align:center;color:var(--text-dim);padding:1rem;">Carregando opções de aluguel…</p>';
  _rentState = { kind: 'track', planId: null, track: null, plans: { track: [], album: [] }, inFlight: false };
  let meta = null;
  try {
    const res = await fetch(`/api/public?track=${encodeURIComponent(trackId)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Não foi possível carregar a faixa.');
    meta = await res.json();
    if (!meta || !meta.ok || !meta.id) throw new Error((meta && meta.error) || 'Faixa indisponível.');
  } catch (err) {
    if (overlay.classList.contains('open')) { if (errEl) errEl.textContent = err.message || 'Erro ao carregar a faixa.'; if (optionsEl) optionsEl.innerHTML = ''; }
    return;
  }
  if (!overlay.classList.contains('open')) return; // usuário fechou enquanto carregava
  const user = await getPlayerUser();
  if (user && ['premium', 'anual'].includes(user.plan)) {
    closePlayerModalOverlay(overlay);
    showToast('Você já é Premium — ouça sem alugar.');
    return;
  }
  _rentState.track = {
    id: meta.id,
    albumId: meta.albumId || null,
    trackNumber: Number(meta.trackNumber) || 0,
    title: meta.title || 'Faixa sem título',
    albumTitle: meta.albumTitle || '',
    coverUrl: normalizeCoverUrl(meta.coverUrl, '')
  };
  let rentalPlans = [];
  try {
    const catalog = await getPlayerCatalog();
    rentalPlans = Array.isArray(catalog.rentalPlans) ? catalog.rentalPlans : [];
  } catch (err) { console.warn('[player] Catálogo de aluguéis indisponível:', err); }
  _rentState.plans.track = rentalPlans.filter((p) => p && p.trackId === _rentState.track.id && p.available !== false && Number(p.price) > 0);
  _rentState.plans.album = rentalPlans.filter((p) => p && p.albumId && p.albumId === _rentState.track.albumId && p.available !== false && Number(p.price) > 0);
  renderRentModalPlayer();
}

function renderRentModalPlayer() {
  const t = _rentState.track;
  if (!t) return;
  const hasTrack = _rentState.plans.track.length > 0;
  const hasAlbum = _rentState.plans.album.length > 0;
  const titleEl = document.getElementById('rentModalPlayerTitle');
  if (titleEl) titleEl.innerHTML = `Alugar <span style="color:var(--accent);">${_rentState.kind === 'track' ? 'faixa' : 'álbum'}</span>`;
  const tabsEl = document.getElementById('rentTabsPlayer');
  if (tabsEl) {
    tabsEl.style.display = hasTrack && hasAlbum ? 'flex' : 'none';
    tabsEl.querySelectorAll('.rent-tab').forEach((tab) => {
      const kind = tab.dataset.rentKind;
      const active = kind === _rentState.kind;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.disabled = (kind === 'track' && !hasTrack) || (kind === 'album' && !hasAlbum);
    });
  }
  const coverEl = document.getElementById('rentTrackCoverPlayer');
  if (coverEl) {
    coverEl.style.backgroundImage = t.coverUrl ? `url('${t.coverUrl}')` : '';
    coverEl.textContent = t.coverUrl ? '' : '♪';
  }
  const titleText = document.getElementById('rentTrackTitlePlayer');
  if (titleText) titleText.textContent = _rentState.kind === 'track' ? t.title : (t.albumTitle || 'Álbum');
  const albumText = document.getElementById('rentTrackAlbumPlayer');
  if (albumText) albumText.textContent = _rentState.kind === 'track' ? (t.albumTitle || 'Joseph Matthos') : 'Acesso a todas as faixas do álbum';
  const optionsEl = document.getElementById('rentOptionsPlayer');
  const errEl = document.getElementById('rentErrorPlayer');
  if (!optionsEl) return;
  const plans = _rentState.kind === 'track' ? _rentState.plans.track : _rentState.plans.album;
  if (!plans.length) {
    _rentState.planId = null;
    optionsEl.innerHTML = '<p style="color:#f0a100;text-align:center;padding:1rem;">Aluguel temporariamente indisponível.</p>';
    return;
  }
  if (errEl) errEl.textContent = '';
  if (!_rentState.planId || !plans.find((p) => p.id === _rentState.planId)) {
    const popular = plans.find((p) => p.popular) || plans.find((p) => p.days === 3) || plans[0];
    _rentState.planId = popular ? popular.id : null;
  }
  optionsEl.innerHTML = plans.map((p) => {
    const selected = p.id === _rentState.planId;
    const days = Number(p.days) || 0;
    const hours = Number(p.hours) || 0;
    let durTxt = '';
    if (days > 0) durTxt += `${days} dia${days > 1 ? 's' : ''}`;
    if (hours > 0) durTxt += `${days > 0 ? ' e ' : ''}${hours}h`;
    if (!durTxt) durTxt = '24h';
    return `<label class="rent-option ${selected ? 'selected' : ''}" data-plan="${esc(p.id)}"><input type="radio" name="rent-plan-player" value="${esc(p.id)}" ${selected ? 'checked' : ''}><span><span class="rent-option-label">${esc(p.label)}</span><span style="display:block;font-size:0.75rem;color:var(--text-dim);">Acesso por ${esc(durTxt)}</span></span><span class="rent-option-price">${esc(formatBRL(p.price))}</span></label>`;
  }).join('');
  optionsEl.querySelectorAll('input[name="rent-plan-player"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      _rentState.planId = radio.value;
      optionsEl.querySelectorAll('.rent-option').forEach((opt) => opt.classList.toggle('selected', opt.dataset.plan === radio.value));
    });
  });
}

async function confirmRentFromPlayer() {
  if (_rentState.inFlight) return;
  const errEl = document.getElementById('rentErrorPlayer');
  const t = _rentState.track;
  if (!t) return;
  const user = await getPlayerUser();
  if (!user) {
    closeAllPlayerModals();
    showToast('Entre na sua conta para alugar.');
    try { window.location.href = `/?rent=${encodeURIComponent(t.id)}`; } catch {}
    return;
  }
  if (!_rentState.planId) { if (errEl) errEl.textContent = 'Escolha um período.'; return; }
  const kind = _rentState.kind;
  const plans = kind === 'track' ? _rentState.plans.track : _rentState.plans.album;
  const selected = plans.find((p) => p.id === _rentState.planId);
  if (!selected) { if (errEl) errEl.textContent = 'Escolha um período.'; return; }
  // M-1: chave de idempotência por tentativa (usuário+item+plano).
  const rentFingerprint = `${user.id || user.email || 'user'}:${t.albumId || 'no-album'}:${kind}:${t.trackNumber ?? 'album'}:${selected.id}`;
  const idempotencyKey = getCheckoutAttemptKeyPlayer('rental', rentFingerprint);
  _rentState.inFlight = true;
  const btn = document.getElementById('rentConfirmBtnPlayer');
  if (btn) { btn.disabled = true; btn.textContent = 'Abrindo checkout…'; }
  try {
    const res = await fetch('/api/payments?type=rental', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        albumId: t.albumId,
        trackIndex: kind === 'track' ? t.trackNumber : null,
        planId: selected.id,
        kind,
        idempotencyKey
      })
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) {
      closeAllPlayerModals();
      showToast('Entre na sua conta para alugar.');
      try { window.location.href = `/?rent=${encodeURIComponent(t.id)}`; } catch {}
      return;
    }
    if (!res.ok || !data || !data.ok || !data.checkoutUrl) {
      if (!['CHECKOUT_IN_PROGRESS', 'IDEMPOTENCY_CONFLICT'].includes(data && data.code)) {
        clearCheckoutAttemptKeyPlayer('rental', rentFingerprint);
      }
      if (errEl) errEl.textContent = (data && data.error) || 'Não foi possível iniciar o pagamento.';
      return;
    }
    window.location.assign(data.checkoutUrl);
  } catch (err) {
    console.error('[player] rent:', err);
    if (errEl) errEl.textContent = 'Gateway de pagamento indisponível.';
  } finally {
    _rentState.inFlight = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Continuar para pagamento'; }
  }
}

function bindPlayerCheckoutModals() {
  document.querySelectorAll('#plansModalPlayer [data-player-modal-close]').forEach((el) => {
    el.addEventListener('click', () => closePlayerModalOverlay(document.getElementById('plansModalPlayer')));
  });
  document.querySelectorAll('#rentModalPlayer [data-player-modal-close]').forEach((el) => {
    el.addEventListener('click', () => closePlayerModalOverlay(document.getElementById('rentModalPlayer')));
  });
  const plansOverlay = document.getElementById('plansModalPlayer');
  plansOverlay?.addEventListener('click', (e) => { if (e.target === plansOverlay) closePlayerModalOverlay(plansOverlay); });
  const rentOverlay = document.getElementById('rentModalPlayer');
  rentOverlay?.addEventListener('click', (e) => { if (e.target === rentOverlay) closePlayerModalOverlay(rentOverlay); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAllPlayerModals(); });
  document.getElementById('rentConfirmBtnPlayer')?.addEventListener('click', () => { confirmRentFromPlayer(); });
  document.getElementById('rentTabsPlayer')?.querySelectorAll('.rent-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      if (tab.disabled) return;
      _rentState.kind = tab.dataset.rentKind === 'album' ? 'album' : 'track';
      _rentState.planId = null;
      renderRentModalPlayer();
    });
  });
}
bindPlayerCheckoutModals();

// ─── ABRIR ÁLBUM ───
window.abrirAlbum = async (albumId) => {
  albumId = normalizeTrackId(albumId);
  if (!albumId) return;
  const ctrl = createCatalogRequest();
  const reqId = ++catalogRequestId;
  switchTab('music');
  setCatalogLoading(true);
  try {
    const res = await fetch(`/api/public?album=${encodeURIComponent(albumId)}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error('Falha de rede');
    const data = await res.json();
    if (reqId !== catalogRequestId) return;
    if (!data.ok || !data.album) throw new Error(data.error || 'Álbum não encontrado.');
    if (normalizeTrackId(data.album.id) !== albumId) throw new Error('ID do álbum incompatível.');
    if (typeof data.album.title !== 'string' || !data.album.title.trim()) throw new Error('Álbum sem título.');
    if (!Array.isArray(data.tracks)) throw new Error('Resposta sem lista de faixas válida.');
    const ac = normalizeCoverUrl(data.album.coverUrl);
    const seen = new Set();
    const tracks = [];
    let invalid = 0;
    for (const t of data.tracks) {
      if (!isValidTrack(t)) { invalid++; continue; }
      const tid = normalizeTrackId(t.id);
      if (seen.has(tid)) { invalid++; continue; }
      const tAlbumId = normalizeTrackId(t.albumId);
      if (tAlbumId !== albumId) { invalid++; continue; }
      seen.add(tid);
      tracks.push({ ...t, coverUrl: ac });
    }
    if (invalid > 0) throw new Error(`Álbum com ${invalid} faixa(s) inválida(s). Contate o suporte.`);
    selectedCatalogContext = { type: 'album', id: data.album.id, name: data.album.title, coverUrl: ac, tracks };
    const header = document.getElementById('albumTracklistHeader');
    if (header) {
      header.style.display = 'flex';
      header.querySelector('.btn-edit-cover')?.remove();
      const sub = header.querySelector('.btn-subscribe-header');
      if (sub) sub.style.display = 'block';
    }
    if (els.albumHeaderCover) els.albumHeaderCover.style.backgroundImage = `url('${ac}')`;
    if (els.albumHeaderTitle) els.albumHeaderTitle.textContent = data.album.title;
    if (els.albumHeaderArtist) els.albumHeaderArtist.textContent = data.album.artist || 'Joseph Matthos';
    if (els.albumHeaderCount) els.albumHeaderCount.textContent = `${tracks.length} faixas`;
    if (tracks.length === 0) {
      if (els.musicList) els.musicList.innerHTML = '<p style="text-align:center;color:#aaa;padding:1rem;">Álbum sem faixas cadastradas.</p>';
      return;
    }
    renderPlayerTrackList(selectedCatalogContext, currentTrackId);
  } catch (e) {
    if (e.name === 'AbortError' || reqId !== catalogRequestId) return;
    console.warn('[player] Falha ao abrir álbum:', e.message);
    showToast(e.message || 'Falha ao abrir álbum.');
  } finally {
    if (reqId === catalogRequestId) setCatalogLoading(false);
  }
};

// ─── ABRIR PLAYLIST ───
window.abrirPlaylist = async (playlistId) => {
  const pl = getPlaylists(); const playlist = pl.find(p => p.id === playlistId);
  if (!playlist) return;
  if (playlist.tracks.length === 0) { showToast('Playlist vazia.'); return; }
  const ctrl = createCatalogRequest();
  const reqId = ++catalogRequestId;
  switchTab('music');
  setCatalogLoading(true);
  try {
    const covers = new Map();
    try {
      const cr = await fetch('/api/public', { signal: ctrl.signal });
      if (cr.ok) {
        const cd = await cr.json();
        if (cd.ok && Array.isArray(cd.albums)) cd.albums.forEach(a => {
          const aid = normalizeTrackId(a.id); if (aid) covers.set(aid, normalizeCoverUrl(a.coverUrl));
        });
      }
    } catch (e) { if (e.name === 'AbortError') return; }
    if (reqId !== catalogRequestId) return;
    const failures = [];
    const fetchTrack = async (id, signal) => {
      try {
        const r = await fetch(`/api/public?track=${encodeURIComponent(id)}`, { signal });
        if (r.status === 404) { failures.push({ id, reason: 'not-found' }); return null; }
        if (!r.ok) { failures.push({ id, reason: `http-${r.status}` }); return null; }
        const d = await r.json();
        if (!d.ok || normalizeTrackId(d.id) !== normalizeTrackId(id)) { failures.push({ id, reason: 'invalid-data' }); return null; }
        let c = DEFAULT_COVER;
        if (d.albumId) { const aid = normalizeTrackId(d.albumId); if (aid && covers.has(aid)) c = covers.get(aid); }
        return { id: d.id, title: d.title, artist: d.artist || 'Joseph Matthos', albumTitle: d.albumTitle, durationSeconds: d.durationSeconds, coverUrl: c };
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        failures.push({ id, reason: 'network' });
        return null;
      }
    };
    const res = await fetchInBatches(playlist.tracks, ctrl.signal, fetchTrack);
    if (reqId !== catalogRequestId) return;
    const seen = new Set(); const valid = [];
    for (const t of res) {
      if (!isValidTrack(t)) continue;
      const tid = normalizeTrackId(t.id);
      if (seen.has(tid)) continue;
      seen.add(tid); valid.push(t);
    }
    if (valid.length === 0) { showToast('Não foi possível carregar as faixas.'); return; }
    if (failures.length > 0) {
      console.warn('[player] Faixas indisponíveis na playlist:', failures);
      showToast(`${failures.length} faixa(s) indisponível(is).`);
    }
    selectedCatalogContext = { type: 'playlist', id: playlist.id, name: playlist.name, coverUrl: playlist.coverUrl || DEFAULT_COVER, tracks: valid };
    const header = document.getElementById('albumTracklistHeader');
    if (header) {
      header.style.display = 'flex';
      const playlistCover = normalizeCoverUrl(playlist.coverUrl, '');
      if (els.albumHeaderCover) {
        els.albumHeaderCover.style.backgroundImage = playlistCover ? `url("${playlistCover}")` : 'none';
        els.albumHeaderCover.style.backgroundColor = '#333';
      }
      if (els.albumHeaderTitle) els.albumHeaderTitle.textContent = playlist.name;
      if (els.albumHeaderArtist) els.albumHeaderArtist.textContent = 'Sua Playlist';
      if (els.albumHeaderCount) els.albumHeaderCount.textContent = `${valid.length} faixas`;
      const sub = header.querySelector('.btn-subscribe-header');
      if (sub) sub.style.display = 'none';
      let eb = header.querySelector('.btn-edit-cover');
      if (!eb) {
        eb = document.createElement('button'); eb.className = 'btn-edit-cover'; eb.textContent = 'Editar Capa';
        eb.setAttribute('aria-label', 'Editar capa da playlist');
        eb.addEventListener('click', () => window.editarCapaPlaylist(playlistId));
        header.appendChild(eb);
      }
    }
    renderPlayerTrackList(selectedCatalogContext, currentTrackId);
  } catch (e) {
    if (e.name === 'AbortError' || reqId !== catalogRequestId) return;
    console.warn('[player] Falha ao abrir playlist:', e);
    showToast('Erro ao carregar playlist.');
  } finally {
    if (reqId === catalogRequestId) setCatalogLoading(false);
  }
};

// A rádio agora vive como ABA do player (startRadio abaixo): monta a
// fila embaralhada da discografia inteira e toca com repeat 'all' —
// sem depender de fila salva no sessionStorage.

// ─── BOOT ───
async function bootPlayer() {
  if (isBooted) return;
  isBooted = true;
  setupMediaSessionHandlers();

  els.playBtn?.addEventListener('click', window.playerPlay);
  els.progressBar?.addEventListener('click', (e) => {
    if (!currentAudio || !Number.isFinite(currentAudio.duration) || currentAudio.duration <= 0) return;
    const r = els.progressBar.getBoundingClientRect();
    if (r.width <= 0) return;
    const p = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    currentAudio.currentTime = p * currentAudio.duration;
    try { updateProgressUI(); } catch (err) { console.warn(err); }
  });
  els.progressBar?.addEventListener('keydown', (e) => {
    if (!currentAudio || !Number.isFinite(currentAudio.duration) || currentAudio.duration <= 0) return;
    let handled = true;
    if (e.key === 'ArrowRight') { e.preventDefault(); currentAudio.currentTime = Math.min(currentAudio.duration, currentAudio.currentTime + 5); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); currentAudio.currentTime = Math.max(0, currentAudio.currentTime - 5); }
    else if (e.key === 'Home') { e.preventDefault(); currentAudio.currentTime = 0; }
    else if (e.key === 'End') { e.preventDefault(); currentAudio.currentTime = currentAudio.duration; }
    else { handled = false; }
    if (handled) { try { updateProgressUI(); } catch (err) { console.warn(err); } }
  });
  els.fullscreenBtn?.addEventListener('click', () => {
    if (!els.container || typeof els.container.requestFullscreen !== 'function') return;
    if (!document.fullscreenElement) els.container.requestFullscreen().catch(e => console.warn(e));
    else { try { document.exitFullscreen().catch(e => console.warn(e)); } catch (e) {} }
  });
  els.miniPlayBtn?.addEventListener('click', () => window.playerPlay());
  els.miniNextBtn?.addEventListener('click', () => window.playerNext(false));
  els.miniPrevBtn?.addEventListener('click', () => window.playerPrev());
  els.miniOpenBtn?.addEventListener('click', () => switchTab('player'));

  // ─── Mini-player retrátil (alça superior recolhe/expande) ───
  const miniCollapseBtn = document.getElementById('miniCollapseBtn');
  if (miniCollapseBtn && els.miniPlayer) {
    let miniCollapsed = false;
    try { miniCollapsed = sessionStorage.getItem('mini_collapsed') === 'true'; } catch {}
    const applyMiniCollapse = (on) => {
      els.miniPlayer.classList.toggle('is-collapsed', on);
      miniCollapseBtn.setAttribute('aria-expanded', on ? 'false' : 'true');
      miniCollapseBtn.setAttribute('aria-label', on ? 'Expandir mini-player' : 'Recolher mini-player');
      miniCollapseBtn.title = on ? 'Expandir mini-player' : 'Recolher mini-player';
    };
    applyMiniCollapse(miniCollapsed);
    miniCollapseBtn.addEventListener('click', () => {
      miniCollapsed = !miniCollapsed;
      try { sessionStorage.setItem('mini_collapsed', String(miniCollapsed)); } catch {}
      applyMiniCollapse(miniCollapsed);
    });
  }

  // ─── Controles da aba Rádio (espelham os da aba player) ───
  document.getElementById('radioPlayBtn')?.addEventListener('click', () => {
    if (!radioIsActive() && (!currentAudio || !currentAudio.src)) { startRadio(); return; }
    requestTogglePlay();
  });
  document.getElementById('radioNextBtn')?.addEventListener('click', () => window.playerNext(false));
  document.getElementById('radioPrevBtn')?.addEventListener('click', () => window.playerPrev());
  document.getElementById('radioShuffleBtn')?.addEventListener('click', () => window.toggleShuffle());
  document.getElementById('radioRepeatBtn')?.addEventListener('click', () => window.toggleRepeat());
  const radioBar = document.getElementById('radioProgressBar');
  radioBar?.addEventListener('click', (e) => {
    if (!currentAudio || !Number.isFinite(currentAudio.duration) || currentAudio.duration <= 0) return;
    const r = radioBar.getBoundingClientRect();
    if (r.width <= 0) return;
    const p = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    currentAudio.currentTime = p * currentAudio.duration;
    try { updateProgressUI(); } catch (err) { console.warn(err); }
  });
  renderRadioTab();
  document.getElementById('shuffleBtn')?.addEventListener('click', window.toggleShuffle);
  document.getElementById('repeatBtn')?.addEventListener('click', window.toggleRepeat);

  // Botão de curtir do miniplayer mantido aqui
  document.getElementById('miniLikeBtn')?.addEventListener('click', () => {
    if (!currentTrackId) return;
    const key = `jm_like_${currentTrackId}`;
    const lk = getLikeState(key);
    if (setLikeState(key, !lk)) { syncLikeUI(currentTrackId, !lk); showToast(!lk ? 'Curtido!' : 'Removido'); }
  });

  document.getElementById('miniShareBtn')?.addEventListener('click', async () => {
    if (!currentTrackMeta) return;
    const url = `${location.origin}/player.html?id=${encodeURIComponent(currentTrackId)}`;
    const sd = { title: `${currentTrackMeta.title} — Joseph Matthos`, url };
    if (navigator.share) { try { await navigator.share(sd); return; } catch {} }
    if (navigator.clipboard) { try { await navigator.clipboard.writeText(url); showToast('Link copiado!'); } catch { showToast('Erro.'); } }
  });

  document.getElementById('miniMuteBtn')?.addEventListener('click', () => {
    if (!currentAudio) return;
    currentAudio.muted = !currentAudio.muted;
    const btn = document.getElementById('miniMuteBtn');
    if (btn) {
      btn.innerHTML = currentAudio.muted
        ? `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>`
        : `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`;
    }
  });

  els.playBtn?.setAttribute('aria-label', 'Play/Pause');
  els.fullscreenBtn?.setAttribute('aria-label', 'Alternar tela cheia');
  els.miniPlayBtn?.setAttribute('aria-label', 'Play/Pause');
  els.miniNextBtn?.setAttribute('aria-label', 'Próxima faixa');
  els.miniPrevBtn?.setAttribute('aria-label', 'Faixa anterior');
  els.miniOpenBtn?.setAttribute('aria-label', 'Abrir player');

  const shuffleBtn = document.getElementById('shuffleBtn');
  if (shuffleBtn) {
    shuffleBtn.style.color = shuffleEnabled ? 'var(--green)' : 'var(--text-dim)';
    shuffleBtn.setAttribute('aria-label', shuffleEnabled ? 'Desativar aleatório' : 'Ativar aleatório');
    shuffleBtn.setAttribute('aria-pressed', shuffleEnabled ? 'true' : 'false');
  }
  const repeatBtn = document.getElementById('repeatBtn');
  if (repeatBtn) {
    repeatBtn.style.color = repeatMode !== 'off' ? 'var(--green)' : 'var(--text-dim)';
    repeatBtn.setAttribute('aria-label', `Repetição: ${repeatMode === 'off' ? 'desligada' : repeatMode === 'all' ? 'álbum' : 'música'}`);
    repeatBtn.setAttribute('aria-pressed', repeatMode !== 'off' ? 'true' : 'false');
  }

  const params = new URLSearchParams(window.location.search);
  const trackId = params.get('id');
  if (trackId) {
    const result = await playTrack(trackId, { contextHint: null });
    if (shouldAdvanceQueue(result) && shuffleEnabled && currentPlaybackContext) initShuffleState(currentPlaybackContext, trackId);
  } else if (params.get('radio') === 'true' || radioIsActive()) {
    // Rádio: aba dedicada, fila embaralhada da discografia inteira.
    switchTab('radio');
    await startRadio();
  } else if (els.title) els.title.textContent = 'Nenhuma faixa selecionada';
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootPlayer, { once: true });
else bootPlayer();
