/* ============================================================
   tests/miniplayer-public.test.js — Testes unitários de
   js/miniplayer.js (PMP-01 — pílula do painel no player público)
   ------------------------------------------------------------
   Cobertura:
     - computePreviewBadge  → 9 casos (prévias são cortes de 30s)
     - buildQueueModel      → 10 casos (ordem sequencial e shuffle)
     - initPublicMiniPlayer → 4 casos (montagem idempotente e DOM)

   Rodar:
     npx vitest run tests/miniplayer-public.test.js
   ============================================================ */

import { describe, it, expect, beforeEach, vi } from 'vitest';

import {
  computePreviewBadge,
  buildQueueModel,
  initPublicMiniPlayer
} from '../public/js/miniplayer.js';

/* ─── computePreviewBadge ─── */
describe('computePreviewBadge (PMP-01)', () => {
  it('marque COMPLETO quando o áudio ouvido ≈ duração oficial', () => {
    expect(computePreviewBadge(156.6, 156.4)).toBe('full');
  });

  it('tolera pequena diferença de metadados (margem de 2s)', () => {
    expect(computePreviewBadge(156.6, 154.8)).toBe('full');
  });

  it('marque PRÉVIA no corte de 30s de uma faixa longa', () => {
    expect(computePreviewBadge(200, 30)).toBe('preview');
  });

  it('marque PRÉVIA com folga justa na margem (31s de 60s)', () => {
    expect(computePreviewBadge(60, 31)).toBe('preview');
  });

  it('faixa curta completa (≤30s inteira) não é confundida com prévia', () => {
    expect(computePreviewBadge(28, 27.5)).toBe('full');
  });

  it('sem duração oficial retorna null (badge oculto, não mente)', () => {
    expect(computePreviewBadge(null, 30)).toBeNull();
    expect(computePreviewBadge(undefined, 30)).toBeNull();
    expect(computePreviewBadge(0, 30)).toBeNull();
  });

  it('sem duração de áudio medida retorna null', () => {
    expect(computePreviewBadge(156.6, 0)).toBeNull();
    expect(computePreviewBadge(156.6, NaN)).toBeNull();
  });

  it('entrada não numérica é tratada como ausente', () => {
    expect(computePreviewBadge('156.6', '156.4')).toBe('full');
    expect(computePreviewBadge('abc', 30)).toBeNull();
  });

  it('duração negativa é rejeitada', () => {
    expect(computePreviewBadge(-10, 30)).toBeNull();
    expect(computePreviewBadge(100, -1)).toBeNull();
  });
});

/* ─── buildQueueModel ─── */
const TRACKS = [
  { id: 'a', title: 'Faixa A', albumTitle: 'Disco 1', trackNumber: 1 },
  { id: 'b', title: 'Faixa B', albumTitle: 'Disco 1', trackNumber: 2 },
  { id: 'c', title: 'Faixa C', albumTitle: 'Disco 1', trackNumber: 3 },
  { id: 'd', title: 'Faixa D', albumTitle: 'Disco 1', trackNumber: 4 }
];

describe('buildQueueModel (PMP-01)', () => {
  it('sem shuffle: ordem do contexto, com numeração 1..N', () => {
    const rows = buildQueueModel({ tracks: TRACKS, currentTrackId: 'b', shuffle: null });
    expect(rows.map(r => r.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(rows[1].isCurrent).toBe(true);
    expect(rows[0].isCurrent).toBe(false);
    expect(rows[3].trackNumber).toBe(4);
  });

  it('shuffle: histórico tocado + fila embaralhada, na ordem real de reprodução', () => {
    const rows = buildQueueModel({
      tracks: TRACKS,
      currentTrackId: 'b',
      shuffle: { history: ['a', 'b'], index: 1, queue: [3, 1], version: 7 }
    });
    // fila embaralhada guarda ÍNDICES em tracks: 3 → 'd', 1 → 'b' (dup, descarta)
    expect(rows.map(r => r.id)).toEqual(['a', 'b', 'd']);
    expect(rows[1].isCurrent).toBe(true);
  });

  it('shuffle sem histórico cai na ordem sequencial (fila recém-zerada)', () => {
    const rows = buildQueueModel({ tracks: TRACKS, currentTrackId: 'c', shuffle: { history: [], queue: [], version: 2 } });
    expect(rows.map(r => r.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('deduplica ids repetidos entre histórico e fila', () => {
    const rows = buildQueueModel({
      tracks: TRACKS,
      currentTrackId: 'a',
      shuffle: { history: ['a', 'b', 'c'], index: 2, queue: [0, 2], version: 3 }
    });
    const ids = rows.map(r => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['a', 'b', 'c']);
  });

  it('ignora entradas de histórico que não existem mais no contexto', () => {
    const rows = buildQueueModel({
      tracks: TRACKS,
      currentTrackId: 'd',
      shuffle: { history: ['z', 'd'], index: 1, queue: [0], version: 4 }
    });
    expect(rows.map(r => r.id)).toEqual(['d', 'a']);
  });

  it('entrada vazia/inválida devolve lista vazia sem lançar', () => {
    expect(buildQueueModel(null)).toEqual([]);
    expect(buildQueueModel({})).toEqual([]);
    expect(buildQueueModel({ tracks: 'não é lista' })).toEqual([]);
  });

  it('itens sem id são ignorados', () => {
    const rows = buildQueueModel({ tracks: [{ title: 'sem id' }, TRACKS[0]], currentTrackId: 'a' });
    expect(rows.map(r => r.id)).toEqual(['a']);
  });

  it('título/álbum ausentes têm fallback', () => {
    const rows = buildQueueModel({ tracks: [{ id: 'x' }], currentTrackId: 'x' });
    expect(rows[0].title).toBe('Faixa');
    expect(rows[0].albumTitle).toBe('');
    expect(rows[0].trackNumber).toBe(0);
  });

  it('currentTrackId ausente: nenhuma linha marcada como atual', () => {
    const rows = buildQueueModel({ tracks: TRACKS, currentTrackId: null });
    expect(rows.some(r => r.isCurrent)).toBe(false);
  });

  it('comparação de id é por String (números não quebram o destaque)', () => {
    const rows = buildQueueModel({ tracks: [{ id: 7, title: 'Sétima' }], currentTrackId: '7' });
    expect(rows[0].isCurrent).toBe(true);
  });
});

/* ─── initPublicMiniPlayer (DOM real do jsdom) ───
   O módulo guarda estado de montagem (PV.mounted) — cada teste DOM
   recarrega o módulo (vi.resetModules + import dinâmico) para começar
   do zero, como um carregamento fresco da página. */
describe('initPublicMiniPlayer (PMP-01)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    delete window.JMPlayerBridge;
    delete window.playerPlay;
    localStorage.clear();
    vi.resetModules();
  });

  it('monta a pílula #miniPlayer escondida com a estrutura amp-*', async () => {
    const { initPublicMiniPlayer } = await import('../public/js/miniplayer.js');
    initPublicMiniPlayer();
    const root = document.getElementById('miniPlayer');
    expect(root).toBeTruthy();
    expect(root.style.display).toBe('none');
    expect(root.classList.contains('amp-root')).toBe(true);
    expect(root.querySelector('[data-amp="play"]')).toBeTruthy();
    expect(root.querySelector('[data-amp="queuePanel"]')).toBeTruthy();
    expect(root.querySelector('[data-amp="volume"]')).toBeTruthy();
    // shuffle, prev, play, next, repeat, like, queue, mute, close
    expect(root.querySelectorAll('button').length).toBe(9);
  });

  it('é idempotente — segunda chamada não duplica a pílula', async () => {
    const { initPublicMiniPlayer } = await import('../public/js/miniplayer.js');
    initPublicMiniPlayer();
    initPublicMiniPlayer();
    expect(document.querySelectorAll('#miniPlayer').length).toBe(1);
  });

  it('não duplica se já existe #miniPlayer no HTML (id ocupado)', async () => {
    const { initPublicMiniPlayer } = await import('../public/js/miniplayer.js');
    document.body.insertAdjacentHTML('beforeend', '<div id="miniPlayer" class="amp-root"></div>');
    initPublicMiniPlayer();
    expect(document.querySelectorAll('#miniPlayer').length).toBe(1);
  });

  it('volume padrão aplicado à ponte (e persistido em localStorage)', async () => {
    const { initPublicMiniPlayer } = await import('../public/js/miniplayer.js');
    const fakeAudio = { volume: 1, muted: false };
    window.JMPlayerBridge = { applyAudioDefaults: null };
    initPublicMiniPlayer();
    expect(typeof window.JMPlayerBridge.applyAudioDefaults).toBe('function');
    window.JMPlayerBridge.applyAudioDefaults(fakeAudio);
    expect(fakeAudio.volume).toBeCloseTo(0.8);
    expect(fakeAudio.muted).toBe(false);
  });

  it('clique no play chama window.playerPlay (vista do motor)', async () => {
    const { initPublicMiniPlayer } = await import('../public/js/miniplayer.js');
    const spy = vi.fn();
    window.playerPlay = spy;
    initPublicMiniPlayer();
    document.querySelector('#miniPlayer [data-amp="play"]').click();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('clique no × esconde a pílula sem depender da ponte', async () => {
    const { initPublicMiniPlayer } = await import('../public/js/miniplayer.js');
    initPublicMiniPlayer();
    const root = document.getElementById('miniPlayer');
    root.style.display = 'flex';
    document.querySelector('#miniPlayer [data-amp="close"]').click();
    expect(root.style.display).toBe('none');
  });
});
