/* ═══════════════════════════════════════════════════════════════════
   JOSEPH MATTHOS — player.css
   Compatível com player.html + player.js v32.9
   ═══════════════════════════════════════════════════════════════════ */

/* ─── 1. VARIÁVEIS ─── */
:root {
  --gold: #d4af37;
  --gold-soft: #c9a242;
  --text-dim: #a7a7a7;
  --green: #1DB954;
  --danger: #ff4d4d;
  --bg-deep: #0b0a0c;
  --bg-panel: #181818;
  --bg-card: #1e1e1e;
  --bg-input: #282828;
  --border-soft: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(255, 255, 255, 0.15);
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
}

/* ─── 2. RESET ESCOPADO AO PLAYER ─── */
body.player-page {
  margin: 0;
  padding: 0;
  background-color: var(--bg-deep);
  color: #fff;
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  overscroll-behavior: none;
  -webkit-font-smoothing: antialiased;
}

body.player-page *,
body.player-page *::before,
body.player-page *::after {
  box-sizing: border-box;
}

body.player-page button {
  font-family: inherit;
  -webkit-tap-highlight-color: transparent;
}

body.player-page button:focus-visible,
body.player-page [tabindex="0"]:focus-visible,
body.player-page [role="slider"]:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: 2px;
  border-radius: 4px;
}

/* ─── 3. CONTAINER FULLSCREEN ─── */
.music-player--fullscreen {
  display: flex;
  flex-direction: column;
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  position: relative;
  overflow: hidden;
  background-color: var(--bg-deep);
  padding-top: var(--safe-top);
  padding-bottom: var(--safe-bottom);
}

.music-player--fullscreen::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image: var(--player-bg, none);
  background-size: cover;
  background-position: center;
  filter: brightness(0.35) saturate(1.2);
  opacity: 0.5;
  z-index: 0;
  pointer-events: none;
}

/* ─── 4. HEADER / TABS ─── */
.player-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.5rem 1.25rem;
  flex-shrink: 0;
  position: relative;
  z-index: 20;
}

.player-icon-btn {
  background: none;
  border: none;
  color: #fff;
  cursor: pointer;
  padding: 0.4rem;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  transition: background 0.2s;
}

.player-icon-btn:hover {
  background: rgba(255, 255, 255, 0.08);
}

.mobile-tabs {
  display: flex;
  gap: 1.5rem;
  align-items: center;
}

.mobile-tab {
  background: none;
  border: none;
  color: var(--text-dim);
  cursor: pointer;
  padding: 0 0 0.5rem 0;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: color 0.2s;
}

.mobile-tab:hover {
  color: #fff;
}

.mobile-tab.active {
  color: #fff;
}

.mobile-tab.active::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 20px;
  height: 2px;
  background: #fff;
  border-radius: 2px;
}

/* ─── 5. GRID PRINCIPAL ─── */
.player-grid {
  flex: 1;
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  min-height: 0;
  z-index: 10;
}

.tab-content {
  display: none !important;
  position: absolute;
  inset: 0;
  flex-direction: column;
  width: 100%;
  height: 100%;
  z-index: 1;
}

.tab-content.active:not([hidden]) {
  display: flex !important;
}

.tab-content[hidden] {
  display: none !important;
}

/* ─── 6. ABA PLAYER ─── */
#tab-player {
  justify-content: space-evenly; /* Melhora a distribuição da capa e controles */
  padding: 1rem 0;
}

.player-col--cover {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
  padding: 0 1rem; /* SP-01: capa grande estilo Spotify (margem lateral curta) */
  margin-bottom: 0.75rem; /* Separa a capa do título */
}

.player-cover-wrap {
  width: 100%;
  max-width: min(100%, 58dvh); /* SP-01: quase largura total, limitada pela altura p/ caber os controles */
  max-height: 58dvh;
  aspect-ratio: 1 / 1;
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.8);
  background: #1a1a1a;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.album-cover {
  width: 100%;
  height: 100%;
  object-fit: contain; /* Mostra a imagem inteira, sem cortar as bordas */
  display: block;
  background-color: #000;
}

.player-col--controls {
  flex-shrink: 0;
  padding-top: 1rem;
  width: 100%;
}

.player-track-info-center {
  text-align: center;
  margin-bottom: 1.5rem;
  padding: 0 1.5rem;
}

.track-title-large {
  font-size: 1.6rem;
  font-weight: 800;
  margin: 0 0 0.3rem;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.track-artist-large {
  font-size: 0.95rem;
  color: var(--text-dim);
  margin: 0;
}

.progress-container {
  width: 100%;
  padding: 0 1.5rem;
  margin-bottom: 1.5rem;
}

.progress-bar {
  width: 100%;
  height: 4px;
  background: rgba(255, 255, 255, 0.2);
  border-radius: 4px;
  cursor: pointer;
  position: relative;
}

.progress-bar[role="slider"] {
  outline-offset: 6px;
}

.progress {
  height: 100%;
  background: var(--gold);
  border-radius: 4px;
  width: 0%;
  transition: width 0.15s linear;
}

.time-info {
  display: flex;
  justify-content: space-between;
  margin-top: 0.5rem;
  font-size: 0.75rem;
  color: var(--text-dim);
  font-variant-numeric: tabular-nums;
}

.controls-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 1.5rem;
}

.control-btn {
  background: none;
  border: none;
  color: var(--text-dim);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0.4rem;
  transition: color 0.2s, transform 0.15s;
}

.control-btn:hover {
  color: #fff;
}

.control-btn:active {
  transform: scale(0.95);
}

.play-btn-large {
  width: 70px;
  height: 70px;
  background: var(--gold);
  border-radius: 50%;
  color: #000;
  justify-content: center;
}

.play-btn-large:hover {
  background: var(--gold-soft);
  color: #000;
}

.play-btn-large svg {
  fill: currentColor;
}

/* ─── 7. ABA ÁLBUNS ─── */
#tab-albums {
  padding: 1rem 1.5rem;
  overflow-y: auto;
  scrollbar-width: none;
}

#tab-albums::-webkit-scrollbar {
  display: none;
}

.albums-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 1rem;
}

.album-card {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  cursor: pointer;
  transition: transform 0.2s;
  border-radius: 8px;
  overflow: hidden;
}

.album-card:hover {
  transform: scale(1.02);
}

.album-card img {
  width: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 8px;
  object-fit: cover;
  background: var(--bg-input);
}

.album-info {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.album-info .album-title {
  font-weight: 700;
  font-size: 0.9rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.album-info .album-sub {
  font-size: 0.75rem;
  color: var(--text-dim);
}

/* ─── 8. ABA MÚSICAS (Lista de Faixas) ─── */
#tab-music {
  padding: 1rem 1.5rem;
  overflow: hidden;
}

.album-tracklist-header {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--border-soft);
  margin-bottom: 0.5rem;
  flex-shrink: 0;
}

.album-tracklist-cover {
  width: 100px;
  height: 100px;
  border-radius: 8px;
  background-size: cover;
  background-position: center;
  background-color: var(--bg-input);
  flex-shrink: 0;
}

.album-tracklist-info {
  flex: 1;
  min-width: 0;
}

.album-tracklist-type {
  font-size: 0.7rem;
  font-weight: 700;
  color: var(--text-dim);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.album-tracklist-title {
  font-size: 0.85rem;
  font-weight: 800;
  margin: 0.15rem 0 0.2rem;
  line-height: 1.1;
  white-space: normal;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.album-tracklist-artist {
  font-size: 0.85rem;
  margin: 0;
  color: var(--text-dim);
}

.album-tracklist-count {
  font-size: 0.75rem;
  color: var(--text-dim);
}

.btn-subscribe-header {
  background: var(--gold);
  color: #000;
  border: none;
  padding: 0.4rem 1rem;
  border-radius: 20px;
  font-weight: 700;
  font-size: 0.8rem;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.2s;
}

.btn-subscribe-header:hover {
  background: var(--gold-soft);
}

/* Rolagem vertical e barra sutil */
.music-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding-bottom: calc(80px + var(--safe-bottom));
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}

.music-list::-webkit-scrollbar {
  width: 4px;
}

.music-list::-webkit-scrollbar-track {
  background: transparent;
}

.music-list::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.2);
  border-radius: 4px;
}

/* Item flexível e textos multilinhas */
.music-item {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 0.8rem 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  cursor: pointer;
  transition: background 0.15s;
  width: 100%;
  min-width: 0;
}

.music-item:hover {
  background: rgba(255, 255, 255, 0.03);
}

.music-item-number {
  text-align: center;
  color: var(--text-dim);
  flex-shrink: 0;
}

.music-item-info {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  overflow: hidden;
  padding-right: 0.5rem;
}

.music-item-title {
  font-size: 0.6rem;
  font-weight: 600;
  color: #fff;
  white-space: normal;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  line-height: 1.25;
}

.music-item.playing .music-item-title {
  color: var(--green);
}

.music-item-artist {
  font-size: 0.6rem;
  color: var(--text-dim);
  white-space: normal;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  line-height: 1.25;
  margin-top: 2px;
}

.music-item-isrc {
  font-size: 0.65rem;
  color: var(--text-dim);
  font-family: monospace;
  background: rgba(255, 255, 255, 0.05);
  padding: 1px 4px;
  border-radius: 3px;
  margin-left: 0.5rem;
}

.music-item-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.8rem;
  flex-shrink: 0;
  color: var(--text-dim);
  margin-left: 0.5rem;
}

.action-icon {
  background: none;
  border: none;
  color: inherit;
  cursor: pointer;
  padding: 0.3rem;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  transition: color 0.15s, background 0.15s;
}

.action-icon:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
}

.music-item-duration {
  font-size: 0.8rem;
  min-width: 35px;
  text-align: right;
  color: var(--text-dim);
  font-variant-numeric: tabular-nums;
  margin-right: 0.2rem;
}

.music-item .play-hover {
  display: none;
}

.music-item:hover .num-text {
  display: none;
}

.music-item:hover .play-hover {
  display: inline;
  color: var(--green);
}

/* ─── 9. ABA LETRA ─── */
#tab-lyrics {
  padding: 1rem 1.5rem 2rem;
  overflow: hidden;
}

.lyrics-scroll {
  height: 100%;
  background: rgba(0, 0, 0, 0.45);
  border: 1px solid var(--border-soft);
  border-radius: 16px;
  overflow-y: auto;
  padding: 2rem 1.5rem;
  text-align: center;
  scrollbar-width: none;
}

.lyrics-scroll::-webkit-scrollbar {
  display: none;
}

.lyrics-empty {
  color: var(--gold-soft);
  font-size: 1.2rem;
  font-style: italic;
  margin-top: 3rem;
}

/* ─── 10. ABA PLAYLISTS ─── */
#tab-playlists {
  padding: 1rem 1.5rem;
  overflow-y: auto;
  scrollbar-width: none;
}

#tab-playlists::-webkit-scrollbar {
  display: none;
}

.playlists-container {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.playlist-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.5rem;
}

.playlist-header h2 {
  font-size: 1.2rem;
  margin: 0;
}

.btn-new-playlist {
  background: var(--gold);
  color: #000;
  border: none;
  padding: 0.5rem 1rem;
  border-radius: 20px;
  font-weight: 700;
  cursor: pointer;
  font-size: 0.8rem;
  transition: background 0.2s;
}

.btn-new-playlist:hover {
  background: var(--gold-soft);
}

.playlist-card {
  background: var(--bg-input);
  border-radius: 8px;
  padding: 1rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  transition: background 0.2s;
}

.playlist-card:hover {
  background: #333;
}

.playlist-info {
  flex: 1;
  min-width: 0;
}

.playlist-info h3 {
  margin: 0 0 0.2rem;
  font-size: 1rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.playlist-info p {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-dim);
}

.playlist-delete-btn {
  background: none;
  border: none;
  color: var(--danger);
  cursor: pointer;
  padding: 0.4rem;
  font-size: 1.1rem;
  border-radius: 50%;
  transition: background 0.2s;
}

.playlist-delete-btn:hover {
  background: rgba(255, 77, 77, 0.15);
}

.btn-edit-cover {
  background: var(--gold);
  color: #000;
  border: none;
  padding: 0.4rem 1rem;
  border-radius: 20px;
  font-weight: 700;
  cursor: pointer;
  font-size: 0.8rem;
  flex-shrink: 0;
  transition: background 0.2s;
}

.btn-edit-cover:hover {
  background: var(--gold-soft);
}

/* ─── 11. MINI-PLAYER ─── */
.mini-player {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  height: calc(72px + var(--safe-bottom));
  background: var(--bg-panel);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 1.5rem;
  border-top: 1px solid var(--border-soft);
  z-index: 9999;
  box-shadow: 0 -4px 15px rgba(0, 0, 0, 0.3);
}

/* Lado Esquerdo: Capa e Info */
.mini-left {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
}

.mini-cover {
  width: 48px;
  height: 48px;
  border-radius: 6px;
  background: #333;
  background-size: cover;
  background-position: center;
  margin-right: 12px;
  flex-shrink: 0;
  box-shadow: 0 2px 8px rgba(0,0,0,0.5);
}

.mini-info {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  overflow: hidden;
}

.mini-title {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 0.9rem;
  color: #fff;
  line-height: 1.2;
}

.mini-artist {
  font-size: 0.75rem;
  color: var(--text-dim);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-top: 2px;
}

/* Lado Central: Controles + Anel */
.mini-center {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.mini-controls {
  display: flex;
  gap: 1rem;
  align-items: center;
}

.mini-controls button {
  background: none;
  border: none;
  color: #fff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  transition: transform 0.2s, opacity 0.2s;
}

.mini-controls button:hover {
  transform: scale(1.1);
  opacity: 0.8;
}

/* Anel de Progresso do Mini-Player */
.mini-progress-ring-container {
  position: relative;
  width: 48px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 0.5rem;
}

.mini-progress-ring {
  position: absolute;
  top: 0;
  left: 0;
  transform: rotate(-90deg);
  pointer-events: none;
}

.mini-progress-ring-circle {
  stroke-dasharray: 138.23; /* 2 * PI * 22 */
  stroke-dashoffset: 138.23;
  transition: stroke-dashoffset 0.2s linear;
  stroke-linecap: round;
}

#miniPlayBtn {
  position: relative;
  z-index: 2;
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-panel);
  border-radius: 50%;
  color: var(--gold);
  transition: transform 0.2s;
  padding: 0;
}

#miniPlayBtn:hover {
  transform: scale(1.1);
}

/* Lado Direito: Ações Extra */
.mini-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.8rem;
  flex: 1;
}

.mini-action {
  background: none;
  border: none;
  color: var(--text-dim);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0.4rem;
  border-radius: 50%;
  transition: color 0.2s, background 0.2s;
}

.mini-action:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
}

.mini-action.active {
  color: var(--green);
}

/* Responsividade do Mini-Player */
@media (max-width: 600px) {
  .mini-right {
    gap: 0.4rem;
  }
  .mini-action {
    padding: 0.2rem;
  }
  .mini-center {
    margin: 0 0.5rem;
  }
  .mini-controls {
    gap: 0.5rem;
  }
  .mini-player {
    padding: 0 1rem;
  }
  #miniShareBtn {
    display: none;
  }
}

/* ─── 12. ESTADO DE BUFFERING ─── */
.music-player--fullscreen.is-buffering::after {
  content: '';
  position: absolute;
  top: calc(var(--safe-top) + 3.5rem);
  left: 50%;
  transform: translateX(-50%);
  width: 24px;
  height: 24px;
  border: 3px solid rgba(212, 175, 55, 0.3);
  border-top-color: var(--gold);
  border-radius: 50%;
  animation: player-spin 0.8s linear infinite;
  z-index: 30;
  pointer-events: none;
}

@keyframes player-spin {
  to { transform: translateX(-50%) rotate(360deg); }
}

/* ─── 13. MENU DE OPÇÕES (Estilo Spotify) ─── */
.track-options-menu {
  position: fixed;
  background: var(--bg-card);
  border-radius: 8px;
  padding: 4px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.8);
  z-index: 10000;
  display: flex;
  flex-direction: column;
  min-width: 220px;
  border: 1px solid var(--border-soft);
}

.track-options-menu button {
  display: flex;
  align-items: center;
  gap: 12px;
  background: none;
  border: none;
  color: var(--text);
  padding: 12px 16px;
  text-align: left;
  cursor: pointer;
  font-size: 0.9rem;
  font-family: inherit;
  border-radius: 4px;
  transition: background 0.2s, color 0.2s;
}

.track-options-menu button:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}

/* Ícones do Menu */
.track-options-menu button svg {
  color: var(--text-dim);
  transition: color 0.2s;
}

.track-options-menu button:hover svg {
  color: #fff;
}

/* Ações na lista de músicas */
.music-item-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem;
  flex-shrink: 0;
  color: var(--text-dim);
  margin-left: 0.5rem;
}

/* Botões de ação (Coração, 3 pontinhos) */
.action-icon {
  background: none;
  border: none;
  color: inherit;
  cursor: pointer;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  transition: color 0.15s, background 0.15s, transform 0.15s;
  opacity: 0.6; /* Deixa o botão mais sutil, estilo Spotify */
}

.music-item:hover .action-icon {
  opacity: 1; /* Aparece mais no hover da linha */
}

.action-icon:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.1);
  transform: scale(1.05);
}

.track-options-menu button:hover {
  background: rgba(255, 255, 255, 0.1);
}

/* ─── 14. MODAL DE PLAYLIST ─── */
.playlist-modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.8);
  z-index: 10001;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
}

.playlist-modal {
  background: var(--bg-card);
  border-radius: 12px;
  width: 100%;
  max-width: 400px;
  padding: 1.5rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  border: 1px solid var(--border-strong);
  max-height: min(80dvh, 700px);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.playlist-modal h3 {
  margin: 0;
  font-size: 1.2rem;
}

.playlist-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 1rem;
  flex-wrap: wrap;
}

.playlist-modal-actions button {
  background: none;
  border: none;
  color: #fff;
  cursor: pointer;
  font-size: 0.9rem;
  padding: 0.5rem 1rem;
  border-radius: 8px;
  transition: background 0.2s;
}

.playlist-modal-actions button:hover {
  background: rgba(255, 255, 255, 0.08);
}

.playlist-modal-actions button.save {
  color: var(--gold);
  font-weight: 700;
}

.playlist-tracks-list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  max-height: 300px;
  overflow-y: auto;
}

/* Ajustes no formulário do Modal */
.playlist-modal .form-group {
  margin-bottom: 0;
}

.playlist-modal .form-group label {
  display: block;
  font-size: 0.75rem;
  color: var(--text-dim);
  margin-bottom: 0.4rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.playlist-modal .form-group input[type="text"] {
  width: 100%;
  padding: 0.8rem;
  background: var(--bg-input);
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  color: #fff;
  font-size: 0.9rem;
  outline: none;
  transition: border-color 0.2s;
}

.playlist-modal .form-group input[type="text"]:focus {
  border-color: var(--gold);
}

.playlist-modal .btn-outline {
  border: 1px dashed var(--border-strong);
  color: var(--text-dim);
  background: transparent;
  padding: 1rem;
  border-radius: 8px;
  transition: all 0.2s;
}

.playlist-modal .btn-outline:hover {
  border-color: var(--gold);
  color: #fff;
  background: rgba(212, 175, 55, 0.05);
}

/* ─── 15. TOAST ─── */
#playerToast {
  position: fixed;
  bottom: 100px;
  left: 50%;
  transform: translateX(-50%) translateY(20px);
  background: rgba(20, 20, 20, 0.95);
  color: #fff;
  padding: 12px 24px;
  border-radius: 30px;
  font-size: 0.9rem;
  font-weight: 600;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
  opacity: 0;
  transition: opacity 0.3s, transform 0.3s;
  z-index: 10000;
  pointer-events: none;
  border: 1px solid var(--border-strong);
  max-width: 90vw;
  text-align: center;
}

#playerToast.visible {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}

/* ─── 16. RESPONSIVIDADE ─── */
@media (max-width: 380px) {
  .mobile-tabs {
    gap: 1rem;
  }
  .play-btn-large {
    width: 60px;
    height: 60px;
  }
  .track-title-large {
    font-size: 1.35rem;
  }
  .albums-list {
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  }
  .album-tracklist-cover {
    width: 80px;
    height: 80px;
  }
  .controls-main {
    padding: 0 1rem;
  }
  .progress-container,
  .player-track-info-center {
    padding: 0 1rem;
  }
}

@media (min-width: 768px) {
  .player-cover-wrap {
    max-width: min(480px, 62dvh);
    max-height: 62dvh;
  }
  .mini-player {
    height: calc(72px + var(--safe-bottom));
  }
  .mini-cover {
    width: 48px;
    height: 48px;
  }
  .albums-list {
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  }
}

@media (min-width: 1024px) {
  /* Aba Rádio espelha a estrutura da aba Player: capa à esquerda,
     info/progresso/controles à direita. */
  #tab-player,
  #tab-radio {
    flex-direction: row;
    align-items: center;
    gap: 3rem;
    padding: 2rem 4rem;
  }
  .player-col--cover {
    flex: 1;
    padding: 0;
    margin-bottom: 0;
  }
  .player-col--controls {
    flex: 1;
    max-width: 500px;
    padding: 0;
  }
  .player-cover-wrap {
    max-width: 560px;
    max-height: 62dvh;
  }
  /* O selo da rádio fica solto no topo, sem participar do fluxo em linha. */
  .radio-tab-header {
    position: absolute;
    top: 1.1rem;
    left: 0;
    right: 0;
    margin-bottom: 0;
    justify-content: center;
  }
}

/* Capa em telas com pouca altura */
@media (max-height: 700px) and (max-width: 767px) {
  .player-col--cover {
    flex: 1 1 auto;
    min-height: 0;
  }

  .player-cover-wrap {
    max-width: min(100%, 40dvh); /* SP-01: continua grande, mas reserva espaço p/ controles */
    max-height: 40dvh;
  }

  .player-track-info-center {
    margin-bottom: 0.75rem;
  }

  .progress-container {
    margin-bottom: 0.75rem;
  }
}

/* ─── 17. PREFERÊNCIA DE MOVIMENTO REDUZIDO ─── */
@media (prefers-reduced-motion: reduce) {
  body.player-page *,
  body.player-page *::before,
  body.player-page *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
  .music-player--fullscreen.is-buffering::after {
    animation: none;
    border-top-color: var(--gold);
    border-color: var(--gold);
  }
}

/* --- Correções de Layout v33.4 --- */

/* A linha inteira precisa ser um container flexível */
.music-item {
  display: flex;
  align-items: center;
  justify-content: space-between; /* Empurra o play-area pra esquerda e as ações pra direita */
  padding: 8px 12px;
  border-radius: 6px;
  transition: background-color 0.2s;
  position: relative;
}

.music-item:hover {
  background-color: rgba(255, 255, 255, 0.1);
}

/* O novo botão que envolve a capa, o número e o texto */
.music-item-play-area {
  display: flex;
  align-items: center;
  flex: 1; /* Ocupa todo o espaço esquerdo disponível */
  background: none;
  border: none;
  color: inherit;
  text-align: left;
  cursor: pointer;
  padding: 0;
  gap: 12px; /* Espaço entre a capa e o texto */
}

/* Área dos botões da direita (Curtir, Duração, Opções) */
.music-item-actions {
  display: flex;
  align-items: center;
  gap: 16px; /* Espaço entre os botões da direita */
  margin-left: 16px;
  flex-shrink: 0; /* Impede que os botões sejam esmagados */
}

/* Ajuste fino do texto para não sobrepor o fundo */
.music-item-info {
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.music-item-title {
  font-weight: 500;
  font-size: 1rem;
  color: #fff;
}

.music-item-artist {
  font-size: 0.85rem;
  color: #b3b3b3;
}

/* Remove o fundo branco padrão do botão de play-area no focus (acessibilidade) */
.music-item-play-area:focus {
  outline: none;
}
.music-item-play-area:focus-visible {
  outline: 2px solid var(--green);
  border-radius: 6px;
}

/* ─── 14. ABA RÁDIO ─── */
.radio-tab-header {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 0.35rem 0 0.15rem;
  margin-bottom: 0.35rem;
  align-self: center;
}
.radio-tab-label {
  font-size: 0.68rem;
  font-weight: 800;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--gold);
}
.radio-live-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #e5484d;
  box-shadow: 0 0 0 0 rgba(229, 72, 77, 0.6);
  animation: radioLivePulse 1.8s ease-out infinite;
  flex-shrink: 0;
}
.radio-tab-header {
  background: rgba(11, 10, 12, 0.55);
  border: 1px solid rgba(212, 175, 55, 0.28);
  border-radius: 999px;
  padding: 0.32rem 0.9rem;
  backdrop-filter: blur(4px);
}
@keyframes radioLivePulse {
  0% { box-shadow: 0 0 0 0 rgba(229, 72, 77, 0.55); }
  70% { box-shadow: 0 0 0 9px rgba(229, 72, 77, 0); }
  100% { box-shadow: 0 0 0 0 rgba(229, 72, 77, 0); }
}
@media (prefers-reduced-motion: reduce) {
  .radio-live-dot { animation: none; }
}
.radio-cover-wrap .album-cover {
  border: 2px solid rgba(212, 175, 55, 0.4);
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6), 0 0 0 6px rgba(212, 175, 55, 0.06);
}
#tab-radio.is-radio-idle .controls-main,
#tab-radio.is-radio-idle .progress-container {
  opacity: 0.45;
  pointer-events: none;
}
.radio-tab-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.7rem;
  flex-wrap: wrap;
  margin-top: 0.4rem;
}
.radio-tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  background: rgba(255, 255, 255, 0.06);
  color: #fff;
  border: 1px solid rgba(212, 175, 55, 0.35);
  border-radius: 999px;
  padding: 0.5rem 1.1rem;
  font-size: 0.85rem;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.15s, transform 0.15s;
}
.radio-tab-btn:hover { background: rgba(212, 175, 55, 0.14); transform: translateY(-1px); }
.radio-tab-btn:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
.radio-tab-btn--start {
  background: var(--gold);
  color: #171310;
  border-color: var(--gold);
  padding: 0.6rem 1.6rem;
  font-size: 0.95rem;
}
.radio-tab-btn--start:hover { background: #e6c05a; }
.radio-tab-btn--danger { border-color: rgba(229, 72, 77, 0.5); color: #ff9ba0; }
.radio-tab-btn--danger:hover { background: rgba(229, 72, 77, 0.14); }
.radio-queue-info {
  text-align: center;
  font-size: 0.78rem;
  color: rgba(255, 255, 255, 0.55);
  margin-top: 0.5rem;
  min-height: 1.1em;
}
.radio-premium-msg {
  text-align: center;
  color: rgba(255, 255, 255, 0.75);
  font-size: 0.9rem;
  line-height: 1.5;
  max-width: 34ch;
  margin: 0 auto;
}
.radio-premium-msg a {
  color: var(--gold);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 3px;
}

/* ─── 15. MINI-PLAYER RETRÁTIL ─── */
.mini-player {
  transition: transform 0.28s ease;
  will-change: transform;
}
/* Alça na borda superior: clicável com a barra aberta e, quando
   recolhida, é o único trecho que permanece visível. */
.mini-collapse-btn {
  position: absolute;
  top: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 56px;
  height: 14px;
  border: 1px solid var(--border-soft);
  border-top: none;
  border-radius: 0 0 10px 10px;
  background: rgba(255, 255, 255, 0.07);
  color: var(--text-dim);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0 0 2px;
  transition: background 0.15s, color 0.15s;
  z-index: 2;
}
.mini-collapse-btn:hover { background: rgba(255, 255, 255, 0.16); color: #fff; }
.mini-collapse-btn:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
.mini-collapse-btn svg { transition: transform 0.28s ease; }
.mini-player.is-collapsed {
  transform: translateY(calc(100% - 14px));
}
.mini-player.is-collapsed .mini-collapse-btn {
  background: rgba(255, 255, 255, 0.1);
}
.mini-player.is-collapsed .mini-collapse-btn svg { transform: rotate(180deg); }
@media (prefers-reduced-motion: reduce) {
  .mini-player, .mini-collapse-btn svg { transition: none; }
}

/* ─── 16. MODAIS DE CHECKOUT NO PLAYER (Alugar / Assinar) ───
   O index estiliza esses blocos via #rentModal (style.css); aqui
   usamos os mesmos visuais com os ids locais do player. */
#rentModalPlayer,
#plansModalPlayer { z-index: 900; }

#rentModalPlayer .rent-track-info {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  padding: 0.9rem 1rem;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  margin-bottom: 1.2rem;
}
#rentModalPlayer .rent-track-cover {
  width: 52px;
  height: 52px;
  border-radius: 8px;
  background: linear-gradient(145deg, #2a252e, #0d0b0e);
  background-size: cover;
  background-position: center;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(212, 175, 55, 0.4);
  font-weight: 900;
  flex-shrink: 0;
}
#rentModalPlayer .rent-track-title { font-size: 0.98rem; font-weight: 600; color: var(--text); }
#rentModalPlayer .rent-track-album { font-size: 0.75rem; color: var(--text-dim); }
#rentModalPlayer .rent-options { display: flex; flex-direction: column; gap: 0.5rem; margin-bottom: 1rem; }
#rentModalPlayer .rent-option {
  display: grid;
  grid-template-columns: 20px 1fr auto;
  align-items: center;
  gap: 0.9rem;
  padding: 0.85rem 1rem;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--card);
  cursor: pointer;
}
#rentModalPlayer .rent-option.selected {
  border-color: var(--gold);
  background: rgba(212, 175, 55, 0.08);
}
#rentModalPlayer .rent-option-label { font-size: 0.95rem; font-weight: 600; }
#rentModalPlayer .rent-option-price { font-size: 1.15rem; font-weight: 900; color: var(--gold); }
#rentModalPlayer .rent-tabs {
  display: flex;
  gap: 0.5rem;
  margin-bottom: 1rem;
}
#rentModalPlayer .rent-tab {
  flex: 1;
  padding: 0.6rem 1rem;
  border-radius: 10px;
  border: 1px solid var(--border-soft);
  background: transparent;
  color: var(--text-dim);
  font-weight: 600;
  font-size: 0.85rem;
  cursor: pointer;
  transition: 0.2s;
}
#rentModalPlayer .rent-tab.active {
  border-color: var(--gold);
  color: var(--gold);
  background: rgba(212, 175, 55, 0.08);
}
#rentModalPlayer .rent-tab:disabled { opacity: 0.4; cursor: not-allowed; }

#plansModalPlayer .plans-grid {
  grid-template-columns: 1fr;
  gap: 1rem;
  margin-top: 0;
}
#plansModalPlayer .plan-card { padding: 1.4rem 1.3rem; }
#plansModalPlayer .plan-price { font-size: 1.9rem; margin: 0.5rem 0 0.2rem; }
#plansModalPlayer .plan-features { margin-bottom: 1.1rem; }
#plansModalPlayer .plan-badge {
  position: absolute;
  top: -10px;
  right: 1rem;
  background: var(--gold);
  color: #0b0a0c;
  font-size: 0.65rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  padding: 0.3rem 0.7rem;
  border-radius: 999px;
}
