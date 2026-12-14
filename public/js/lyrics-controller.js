// js/lyrics-controller.js
import { parseLRC } from './lrc-parser.js';

let activeAudio = null;
let lines = [];
let currentIndex = -1;
let panelEl = null;
let listEl = null;
let rafId = null;
let loadToken = 0;

function ensurePanel() {
  if (panelEl) return panelEl;
  panelEl = document.createElement('div');
  panelEl.id = 'lyricsPanel';
  panelEl.className = 'lyrics-panel';
  panelEl.setAttribute('aria-hidden', 'true');
  panelEl.innerHTML = `
    <div class="lyrics-header">
      <span>Letra</span>
      <button type="button" class="lyrics-close" aria-label="Fechar letras">✕</button>
    </div>
    <div class="lyrics-list" role="log" aria-live="polite"></div>
  `;
  document.body.appendChild(panelEl);
  listEl = panelEl.querySelector('.lyrics-list');
  panelEl.querySelector('.lyrics-close').addEventListener('click', closeLyrics);
  return panelEl;
}

export function closeLyrics() {
  if (!panelEl) return;
  panelEl.classList.remove('open');
  panelEl.setAttribute('aria-hidden', 'true');
  cancelAnimationFrame(rafId);
  rafId = null;
}

export function openLyrics() {
  ensurePanel();
  panelEl.classList.add('open');
  panelEl.setAttribute('aria-hidden', 'false');
  startLoop();
}

function renderLines() {
  if (!listEl) return;
  listEl.innerHTML = '';
  lines.forEach((l, i) => {
    const p = document.createElement('p');
    p.className = 'lyrics-line';
    p.dataset.index = String(i);
    p.textContent = l.text || '♪';
    listEl.appendChild(p);
  });
  currentIndex = -1;
}

function setActive(i) {
  if (i === currentIndex) return;
  currentIndex = i;
  if (!listEl) return;
  const prev = listEl.querySelector('.lyrics-line.active');
  if (prev) prev.classList.remove('active');
  const el = listEl.querySelector(`.lyrics-line[data-index="${i}"]`);
  if (el) {
    el.classList.add('active');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function startLoop() {
  cancelAnimationFrame(rafId);
  const tick = () => {
    if (!activeAudio || !lines.length) { rafId = requestAnimationFrame(tick); return; }
    const t = activeAudio.currentTime || 0;
    // Encontra a última linha cujo tempo <= t
    let lo = 0, hi = lines.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].time <= t) { idx = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    setActive(idx);
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}

export async function loadLyricsForTrack(trackId, audioEl) {
  const token = ++loadToken;
  activeAudio = audioEl || null;
  lines = [];
  currentIndex = -1;
  if (!trackId) { renderLines(); return; }

  try {
    const url = `/lyrics/${encodeURIComponent(trackId)}.lrc`;
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const txt = await res.text();
    if (token !== loadToken) return; // outra faixa carregou no meio
    const parsed = parseLRC(txt);
    lines = parsed.lines || [];
    ensurePanel();
    renderLines();
    if (panelEl && panelEl.classList.contains('open')) startLoop();
  } catch (e) {
    if (token !== loadToken) return;
    lines = [];
    ensurePanel();
    if (listEl) listEl.innerHTML = '<p class="lyrics-empty">Letra não disponível para esta faixa.</p>';
  }
}

export function toggleLyrics() {
  ensurePanel();
  if (panelEl.classList.contains('open')) closeLyrics();
  else openLyrics();
}
