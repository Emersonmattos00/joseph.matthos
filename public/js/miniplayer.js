/* ============================================================
   js/miniplayer.js — v1.0 (PMP-01)
   ------------------------------------------------------------
   Miniplayer público do player: a MESMA pílula do painel
   administrativo (js/admin/miniplayer.js — classes amp-*,
   ícones estilo Spotify, barra de progresso com thumb, fila
   expansível, volume) montada no player.html em substituição
   ao mini-player antigo (coração/compartilhar/anel).

   Diferença fundamental para o painel: aqui o módulo NÃO tem
   <audio> próprio. O player.js troca o elemento de áudio a cada
   faixa (snapshot/ownership) e decide o áudio no servidor
   (/api/stream → prévia ou completo). Esta pílula é uma VISTA
   do motor: lê estado pela ponte window.JMPlayerBridge e
   aciona os mesmos controles públicos (playerPlay, playerNext,
   playerPrev, toggleShuffle, toggleRepeat, tocarMusicaDaLista).

   Regras de visibilidade (mantidas do mini antigo):
   - aparece quando a aba ativa NÃO é "player" e há faixa carregada
     (player.js escreve style.display em updateTabState/commitTrack);
   - ×  = esconde a pílula (a reprodução continua; voltar a
     navegar entre abas traz a pílula de volta);
   - clique na capa/título = abre a aba player (equivalente do
     antigo botão "expandir").

   Badge PRÉVIA/COMPLETO: o servidor entrega o melhor nível
   autorizado; o cliente deduz pelo tempo (prévias são cortes de
   30s — gerar-previews.js). Sem referência de duração, o badge
   fica oculto em vez de afirmar errado.

   Teclado: Espaço = tocar/pausar, ←/→ = ±10s (ignora alvos
   editáveis e botões/link focalizados — difere do painel, que tem
   menos conteúdo clicável na página).

   API pública:
     initPublicMiniPlayer()        — monta a pílula (idempotente)
     computePreviewBadge(...)      — pura (testada)
     buildQueueModel(...)          — pura (testada)
   ============================================================ */

'use strict';

import { safeMediaUrl, formatTime } from './utils.js';

const LS_KEY = 'jmPlayerMiniPrefs';
const TICK_MS = 250;

// ─────────────────────────────────────────────────────────────
// Ícones SVG estilo Spotify (16×16, currentColor) — idênticos aos do painel
// ─────────────────────────────────────────────────────────────
const SVG_ATTRS = 'width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"';
const STROKE = 'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"';

const ICONS = {
  shuffle: `<svg ${SVG_ATTRS} ${STROKE}>
    <path d="M1.5 3.5h2.2c.9 0 1.74.42 2.26 1.12l4.08 5.26c.52.7 1.36 1.12 2.26 1.12H14"/>
    <path d="M1.5 11.5h2.2c.9 0 1.74-.42 2.26-1.12l.7-.9"/>
    <path d="M8.06 5.62l.68-.92c.52-.7 1.36-1.2 2.26-1.2H14"/>
    <path d="M12.3 1.9 14 3.5l-1.7 1.6"/>
    <path d="M12.3 9.9 14 11.5l-1.7 1.6"/>
  </svg>`,
  prev: `<svg ${SVG_ATTRS}>
    <path d="M3.5 2.8v10.4" ${STROKE}/>
    <path d="M13 3.6v8.8L5.4 8 13 3.6Z" fill="currentColor"/>
  </svg>`,
  next: `<svg ${SVG_ATTRS}>
    <path d="M12.5 2.8v10.4" ${STROKE}/>
    <path d="M3 3.6v8.8L10.6 8 3 3.6Z" fill="currentColor"/>
  </svg>`,
  play: `<svg ${SVG_ATTRS}>
    <path d="M4.4 2.9v10.2L13.4 8 4.4 2.9Z" fill="currentColor"/>
  </svg>`,
  pause: `<svg ${SVG_ATTRS}>
    <path d="M4.9 3.2v9.6M11.1 3.2v9.6" stroke="currentColor" stroke-width="2.7" stroke-linecap="butt"/>
  </svg>`,
  repeat: `<svg ${SVG_ATTRS} ${STROKE}>
    <path d="M4.6 3.5h6.2a3 3 0 0 1 3 3v1.4"/>
    <path d="M11.6 5.9 14 8.1l-2.4 2.2"/>
    <path d="M11.4 12.5H5.2a3 3 0 0 1-3-3V7.9"/>
    <path d="M4.4 10.1 2 7.9l2.4-2.2"/>
  </svg>`,
  repeat1: `<svg ${SVG_ATTRS} ${STROKE}>
    <path d="M4.6 3.5h6.2a3 3 0 0 1 3 3v1.4"/>
    <path d="M11.6 5.9 14 8.1l-2.4 2.2"/>
    <path d="M11.4 12.5H5.2a3 3 0 0 1-3-3V7.9"/>
    <path d="M4.4 10.1 2 7.9l2.4-2.2"/>
    <text x="7.6" y="10.6" font-size="6.5" font-weight="700" text-anchor="middle"
          fill="currentColor" stroke="none" font-family="Inter, sans-serif">1</text>
  </svg>`,
  queue: `<svg ${SVG_ATTRS} ${STROKE}>
    <path d="M2.5 4.2h11M2.5 8h11M2.5 11.8h6.5"/>
  </svg>`,
  volHigh: `<svg ${SVG_ATTRS}>
    <path d="M2.2 6v4h2.6l3.6 3.2V2.8L4.8 6H2.2Z" fill="currentColor"/>
    <path d="M10.6 5.3a4 4 0 0 1 0 5.4M12.6 3.4a6.8 6.8 0 0 1 0 9.2" ${STROKE}/>
  </svg>`,
  volLow: `<svg ${SVG_ATTRS}>
    <path d="M2.2 6v4h2.6l3.6 3.2V2.8L4.8 6H2.2Z" fill="currentColor"/>
    <path d="M10.6 5.3a4 4 0 0 1 0 5.4" ${STROKE}/>
  </svg>`,
  volMute: `<svg ${SVG_ATTRS}>
    <path d="M2.2 6v4h2.6l3.6 3.2V2.8L4.8 6H2.2Z" fill="currentColor"/>
    <path d="M10.6 6.1l3.8 3.8M14.4 6.1l-3.8 3.8" ${STROKE}/>
  </svg>`,
  close: `<svg ${SVG_ATTRS} ${STROKE}>
    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/>
  </svg>`
};

function setIcon(el, svg) {
  if (el) el.innerHTML = svg;
}

// ─────────────────────────────────────────────────────────────
// Funções puras (exportadas para teste)
// ─────────────────────────────────────────────────────────────

/* Badge PRÉVIA/COMPLETO deduzido do tempo: as prévias são cortes
   de 30s (ffmpeg -t 30), então uma duração ouvida ≥2s menor que a
   duração oficial da faixa indica prévia. Retorna null quando não
   há como afirmar (sem duração oficial ou áudio ainda não medido) —
   o badge fica oculto em vez de mentir. */
export function computePreviewBadge(durationSeconds, audioDuration) {
  const total = Number(durationSeconds);
  const dur = Number(audioDuration);
  if (!Number.isFinite(total) || total <= 0) return null;
  if (!Number.isFinite(dur) || dur <= 0) return null;
  return dur + 2 < total ? 'preview' : 'full';
}

/* Modelo da fila expansível (ordem real de reprodução):
   - shuffle desligado → ordem do contexto (álbum/playlist/rádio);
   - shuffle ligado    → histórico já tocado + próximas da fila
     embaralhada (mesma semântica de ordem da pílula do painel).
   Deduplica por id e marca a faixa atual. */
export function buildQueueModel(options) {
  const { tracks, currentTrackId, shuffle } = options || {};
  const list = Array.isArray(tracks) ? tracks : [];
  const byId = new Map();
  for (const t of list) {
    if (t && t.id != null) byId.set(String(t.id), t);
  }
  const rows = [];
  const seen = new Set();
  const push = (t) => {
    if (!t || t.id == null) return false;
    const id = String(t.id);
    if (seen.has(id)) return false;
    seen.add(id);
    rows.push({
      id,
      title: String(t.title || 'Faixa'),
      albumTitle: String(t.albumTitle || ''),
      trackNumber: Number(t.trackNumber) || 0,
      isCurrent: currentTrackId != null && id === String(currentTrackId)
    });
    return true;
  };

  const sh = shuffle && Array.isArray(shuffle.history) ? shuffle : null;
  const shuffleActive = !!(sh && sh.history.length);
  if (shuffleActive) {
    sh.history.forEach((id) => push(byId.get(String(id))));
    const queueIdx = Array.isArray(sh.queue) ? sh.queue : [];
    queueIdx.forEach((idx) => push(list[Number(idx)]));
  }
  if (!rows.length) list.forEach((t) => push(t));
  return rows;
}

// ─────────────────────────────────────────────────────────────
// Estado da pílula (sem <audio> próprio — só refs de UI e prefs)
// ─────────────────────────────────────────────────────────────
const PV = {
  mounted: false,
  ui: null,
  volume: 0.8,
  muted: false,
  queueOpen: false,
  lastAudio: null,
  lastTrackId: null,
  lastQueueKey: null,
  playing: null,
  shuffleOn: null,
  repeatMode: null,
  badgeKey: null
};

function bridge() {
  return (typeof window !== 'undefined' && window.JMPlayerBridge) || null;
}

// ─────────────────────────────────────────────────────────────
// Prefs de volume/mudo (localStorage) — reaplicadas a CADA novo
// elemento <audio>, porque o player cria um Audio() por faixa.
// ─────────────────────────────────────────────────────────────
function loadPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    if (typeof raw.volume === 'number' && raw.volume >= 0 && raw.volume <= 1) PV.volume = raw.volume;
    PV.muted = raw.muted === true;
  } catch { /* prefs corrompidas: usa defaults */ }
}

function savePrefs() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ volume: PV.volume, muted: PV.muted }));
  } catch { /* storage indisponível: ignora */ }
}

function applyAudioPrefs(audio) {
  if (!audio) return;
  try {
    audio.volume = PV.muted ? 0 : PV.volume;
    audio.muted = PV.muted;
  } catch { /* elemento sem fonte */ }
}

// ─────────────────────────────────────────────────────────────
// Montagem (estrutura idêntica à pílula do painel)
// ─────────────────────────────────────────────────────────────
export function initPublicMiniPlayer() {
  if (PV.mounted || typeof document === 'undefined') return;
  if (document.getElementById('miniPlayer')) { PV.mounted = true; return; }
  loadPrefs();
  PV.mounted = true;

  const root = document.createElement('div');
  root.className = 'amp-root';
  root.id = 'miniPlayer';
  root.style.display = 'none'; // updateTabState/commitTrack controlam a visibilidade
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Mini-player');
  root.innerHTML = `
    <div class="amp-progress" data-amp="progress" role="slider" aria-label="Progresso da faixa"
         aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="-1">
      <div class="amp-progress__fill"></div>
      <div class="amp-progress__thumb"></div>
    </div>
    <div class="amp-main">
      <button class="amp-btn amp-btn--icon amp-btn--opt" data-amp="shuffle" type="button" title="Aleatório" aria-label="Aleatório" aria-pressed="false"></button>
      <button class="amp-btn amp-btn--icon" data-amp="prev" type="button" title="Anterior" aria-label="Faixa anterior"></button>
      <button class="amp-btn amp-btn--play" data-amp="play" type="button" title="Tocar/Pausar" aria-label="Tocar ou pausar"></button>
      <button class="amp-btn amp-btn--icon" data-amp="next" type="button" title="Próxima" aria-label="Próxima faixa"></button>
      <button class="amp-btn amp-btn--icon amp-btn--opt" data-amp="repeat" type="button" title="Repetir" aria-label="Repetir" aria-pressed="false"></button>
      <div class="amp-info" data-amp="info" role="button" tabindex="0" title="Abrir player" aria-label="Abrir player completo">
        <div class="amp-cover" data-amp="cover" aria-hidden="true"></div>
        <div class="amp-meta">
          <span class="amp-title" data-amp="title">—</span>
          <span class="amp-sub">
            <span data-amp="album"></span>
            <span class="amp-badge" data-amp="badge" hidden></span>
          </span>
        </div>
      </div>
      <span class="amp-time" data-amp="time">0:00</span>
      <button class="amp-btn amp-btn--icon" data-amp="queue" type="button" title="Fila" aria-label="Fila de faixas"></button>
      <div class="amp-vol" data-amp="volwrap">
        <button class="amp-btn amp-btn--icon" data-amp="mute" type="button" title="Mudo" aria-label="Mudo"></button>
        <input class="amp-vol__range" data-amp="volume" type="range" min="0" max="100" step="1" aria-label="Volume">
      </div>
      <button class="amp-btn amp-btn--icon" data-amp="close" type="button" title="Fechar mini-player" aria-label="Fechar mini-player"></button>
    </div>
    <div class="amp-queue" data-amp="queuePanel" hidden>
      <div class="amp-queue__head">Fila · <span data-amp="queueCount">0</span> faixa(s)</div>
      <div class="amp-queue__list" data-amp="queueList" role="listbox" aria-label="Fila de faixas"></div>
    </div>`;
  document.body.appendChild(root);

  PV.ui = {
    root,
    progress: root.querySelector('[data-amp="progress"]'),
    fill: root.querySelector('.amp-progress__fill'),
    thumb: root.querySelector('.amp-progress__thumb'),
    play: root.querySelector('[data-amp="play"]'),
    prev: root.querySelector('[data-amp="prev"]'),
    next: root.querySelector('[data-amp="next"]'),
    shuffle: root.querySelector('[data-amp="shuffle"]'),
    repeat: root.querySelector('[data-amp="repeat"]'),
    info: root.querySelector('[data-amp="info"]'),
    title: root.querySelector('[data-amp="title"]'),
    album: root.querySelector('[data-amp="album"]'),
    badge: root.querySelector('[data-amp="badge"]'),
    cover: root.querySelector('[data-amp="cover"]'),
    time: root.querySelector('[data-amp="time"]'),
    queueBtn: root.querySelector('[data-amp="queue"]'),
    queuePanel: root.querySelector('[data-amp="queuePanel"]'),
    queueList: root.querySelector('[data-amp="queueList"]'),
    queueCount: root.querySelector('[data-amp="queueCount"]'),
    volume: root.querySelector('[data-amp="volume"]'),
    muteBtn: root.querySelector('[data-amp="mute"]'),
    volwrap: root.querySelector('[data-amp="volwrap"]'),
    close: root.querySelector('[data-amp="close"]')
  };

  setIcon(PV.ui.shuffle, ICONS.shuffle);
  setIcon(PV.ui.prev, ICONS.prev);
  setIcon(PV.ui.next, ICONS.next);
  setIcon(PV.ui.queueBtn, ICONS.queue);
  setIcon(PV.ui.close, ICONS.close);
  setIcon(PV.ui.play, ICONS.play);
  setIcon(PV.ui.repeat, ICONS.repeat);
  setVolumeIcon();

  bindUi();
  bindKeyboard();

  // Hook para o player aplicar volume/mudo salvos em cada novo <audio>
  // (chamado pelo prepareTrack antes do play — sem "volume reseta a cada faixa").
  const b = bridge();
  if (b) { try { b.applyAudioDefaults = applyAudioPrefs; } catch { /* ponte ausente */ } }

  setInterval(tick, TICK_MS);
}

// ─────────────────────────────────────────────────────────────
// Binds de UI
// ─────────────────────────────────────────────────────────────
function bindUi() {
  const u = PV.ui;
  u.play.addEventListener('click', () => { window.playerPlay?.(); tick(); });
  u.prev.addEventListener('click', () => { window.playerPrev?.(); });
  u.next.addEventListener('click', () => { window.playerNext?.(false); });
  u.shuffle.addEventListener('click', () => { window.toggleShuffle?.(); tick(); });
  u.repeat.addEventListener('click', () => { window.toggleRepeat?.(); tick(); });
  u.queueBtn.addEventListener('click', () => { PV.queueOpen = !PV.queueOpen; paintQueueOpen(); PV.lastQueueKey = null; tick(); });
  u.close.addEventListener('click', () => {
    PV.queueOpen = false;
    u.root.style.display = 'none'; // reprodução continua; trocar de aba traz de volta
  });
  u.info.addEventListener('click', () => {
    document.querySelector('.mobile-tab[data-tab="player"]')?.click();
  });
  u.info.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      document.querySelector('.mobile-tab[data-tab="player"]')?.click();
    }
  });
  u.muteBtn.addEventListener('click', () => {
    PV.muted = !PV.muted;
    applyAudioPrefs(PV.lastAudio);
    savePrefs();
    paintVolume();
  });
  u.volume.addEventListener('input', () => {
    PV.volume = Math.min(1, Math.max(0, Number(u.volume.value) / 100 || 0));
    PV.muted = PV.volume === 0;
    applyAudioPrefs(PV.lastAudio);
    savePrefs();
    paintVolume();
  });

  // Seek: clique + arrasto na barra (igual ao painel)
  const seekFromEvent = (e) => {
    const audio = PV.lastAudio;
    if (!audio || !Number.isFinite(audio.duration)) return;
    const rect = u.progress.getBoundingClientRect();
    const x = (e.clientX ?? 0) - rect.left;
    const pct = Math.min(1, Math.max(0, rect.width ? x / rect.width : 0));
    try { audio.currentTime = pct * audio.duration; } catch { /* faixa não pronta */ }
  };
  u.progress.addEventListener('pointerdown', (e) => {
    seekFromEvent(e);
    const move = (ev) => seekFromEvent(ev);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
}

function bindKeyboard() {
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    const audio = PV.lastAudio;
    const t = e.target;
    const editable = t && (t.isContentEditable
      || /INPUT|TEXTAREA|SELECT/.test(String(t.tagName || '')));
    if (editable) return;
    if (e.code === 'Space') {
      // Não rouba o Espaço de botões/links/itens focalizados (página tem listas)
      const interactive = t && typeof t.closest === 'function'
        && t.closest('button, a, [role="tab"], [role="option"], [role="menuitem"]');
      if (interactive) return;
      e.preventDefault();
      window.playerPlay?.();
    } else if (e.key === 'ArrowLeft' && audio && Number.isFinite(audio.duration)) {
      e.preventDefault();
      try { audio.currentTime = Math.max(0, audio.currentTime - 10); } catch { /* noop */ }
    } else if (e.key === 'ArrowRight' && audio && Number.isFinite(audio.duration)) {
      e.preventDefault();
      try { audio.currentTime = Math.min(audio.duration, audio.currentTime + 10); } catch { /* noop */ }
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Pintura (tick de 250ms — mesma cadência do updateProgressUI)
// ─────────────────────────────────────────────────────────────
function tick() {
  const u = PV.ui;
  if (!u) return;
  const b = bridge();
  const audio = b?.getAudio?.() || null;
  const meta = b?.getMeta?.() || null;

  // Troca de elemento <audio> (cada faixa cria um novo) → reaplica prefs
  if (audio !== PV.lastAudio) {
    PV.lastAudio = audio;
    applyAudioPrefs(audio);
    PV.lastQueueKey = null;
  }
  if (meta && meta.id !== PV.lastTrackId) {
    PV.lastTrackId = meta.id != null ? String(meta.id) : null;
    paintMeta(meta);
    PV.lastQueueKey = null;
  }

  paintPlayback(audio, meta);
  paintModeButtons(b);
  paintVolume();
  maybePaintQueue(b);
}

function paintMeta(meta) {
  const u = PV.ui;
  u.title.textContent = meta.title || '—';
  u.album.textContent = meta.albumTitle || '';
  // Capa: <img> segura (mesma política do painel — A-18)
  const safe = safeMediaUrl(meta.coverUrl);
  u.cover.textContent = '';
  if (safe) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = safe;
    img.addEventListener('error', () => { img.remove(); u.cover.textContent = '♪'; }, { once: true });
    u.cover.appendChild(img);
  } else {
    u.cover.textContent = '♪';
  }
}

function paintPlayback(audio, meta) {
  const u = PV.ui;
  const cur = audio?.currentTime || 0;
  const dur = audio && Number.isFinite(audio.duration) ? audio.duration : 0;
  const pct = dur > 0 ? (cur / dur) * 100 : 0;
  u.fill.style.width = pct + '%';
  u.thumb.style.left = pct + '%';
  u.progress.setAttribute('aria-valuenow', String(Math.round(pct)));
  u.time.textContent = dur > 0 ? `${formatTime(cur)} / ${formatTime(dur)}` : formatTime(cur);

  const playing = !!(audio && !audio.paused && !audio.ended);
  if (playing !== PV.playing) {
    PV.playing = playing;
    setIcon(u.play, playing ? ICONS.pause : ICONS.play);
  }

  // Badge PRÉVIA/COMPLETO — só afirma quando dá para deduzir do tempo
  const badge = computePreviewBadge(meta?.durationSeconds, audio?.duration);
  const key = badge || '';
  if (key !== PV.badgeKey) {
    PV.badgeKey = key;
    if (badge) {
      u.badge.hidden = false;
      u.badge.textContent = badge === 'full' ? 'COMPLETO' : 'PRÉVIA';
      u.badge.classList.toggle('is-full', badge === 'full');
    } else {
      u.badge.hidden = true;
      u.badge.textContent = '';
      u.badge.classList.remove('is-full');
    }
  }
}

function paintModeButtons(b) {
  const u = PV.ui;
  const shuffleOn = !!(b?.isShuffle?.());
  if (shuffleOn !== PV.shuffleOn) {
    PV.shuffleOn = shuffleOn;
    u.shuffle.classList.toggle('is-on', shuffleOn);
    u.shuffle.setAttribute('aria-pressed', String(shuffleOn));
  }
  const repeatMode = b?.getRepeat?.() || 'off';
  if (repeatMode !== PV.repeatMode) {
    PV.repeatMode = repeatMode;
    setIcon(u.repeat, repeatMode === 'one' ? ICONS.repeat1 : ICONS.repeat);
    u.repeat.classList.toggle('is-on', repeatMode !== 'off');
    u.repeat.setAttribute('aria-pressed', String(repeatMode !== 'off'));
    u.repeat.title = repeatMode === 'off' ? 'Repetir: desligado'
      : (repeatMode === 'all' ? 'Repetir: fila' : 'Repetir: faixa');
  }
}

function setVolumeIcon() {
  const u = PV.ui;
  if (!u) return;
  const v = PV.muted ? 0 : PV.volume;
  setIcon(u.muteBtn, v === 0 ? ICONS.volMute : (v < 0.5 ? ICONS.volLow : ICONS.volHigh));
}

function paintVolume() {
  const u = PV.ui;
  if (!u) return;
  const v = PV.muted ? 0 : PV.volume;
  const pct = String(Math.round(v * 100));
  if (u.volume.value !== pct) u.volume.value = pct;
  u.volume.disabled = PV.muted;
  u.muteBtn.title = PV.muted ? 'Ativar som' : 'Mudo';
  u.volwrap.style.setProperty('--amp-vol', `${v * 100}%`);
  setVolumeIcon();
}

function paintQueueOpen() {
  const u = PV.ui;
  u.queuePanel.hidden = !PV.queueOpen;
}

// Repinta a fila só quando algo relevante mudou (faixa, contexto,
// embaralhamento) — evita reconstruir DOM a cada tick.
function maybePaintQueue(b) {
  const u = PV.ui;
  paintQueueOpen();
  if (!PV.queueOpen) return;
  const ctx = b?.getContext?.() || null;
  const order = b?.getShuffleOrder?.() || null;
  const key = [
    ctx?.type || '', ctx?.id || '', PV.lastTrackId || '',
    order?.version ?? '', order?.index ?? '', order?.history?.length ?? 0
  ].join('|');
  if (key === PV.lastQueueKey) return;
  PV.lastQueueKey = key;

  const tracks = Array.isArray(ctx?.tracks) ? ctx.tracks : [];
  const rows = buildQueueModel({
    tracks,
    currentTrackId: PV.lastTrackId,
    shuffle: order
  });
  u.queueCount.textContent = String(rows.length);
  u.queueList.textContent = '';
  rows.forEach((row, oi) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'amp-queue__row' + (row.isCurrent ? ' is-current' : '');
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', row.isCurrent ? 'true' : 'false');
    const num = document.createElement('span');
    num.className = 'amp-queue__num';
    num.textContent = row.isCurrent ? (PV.playing ? '▶' : '⏸') : String(row.trackNumber || oi + 1);
    const label = document.createElement('span');
    label.className = 'amp-queue__title';
    label.textContent = row.title;
    const sub = document.createElement('span');
    sub.className = 'amp-queue__sub';
    sub.textContent = row.albumTitle || '';
    label.appendChild(sub);
    btn.appendChild(num);
    btn.appendChild(label);
    btn.addEventListener('click', () => {
      // 'queue' = navegação pela fila: não reinicia o embaralhamento
      window.tocarMusicaDaLista?.(row.id, 'queue');
    });
    u.queueList.appendChild(btn);
  });
}
