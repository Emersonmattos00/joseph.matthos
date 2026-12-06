/* ============================================================
   tests/radio-queue.test.js — RADIO-01 (06/12/2026)
   ------------------------------------------------------------
   Cobertura do coletor canônico da fila da rádio:
     - collectRadioTracks → 14 casos

   Regressão-alvo: "a rádio lista 336 e diverge do total que é
   388 áudios completos". A causa frontal era o coletor antigo do
   site.js descartar faixa sem track_number (NULL em importações
   em massa). Aqui a regra nova fica travada por teste: faixa sem
   número NUNCA é descartada — recebe a posição na tracklist.

   Rodar:
     npx vitest run tests/radio-queue.test.js
   ============================================================ */

import { describe, it, expect } from 'vitest';

import { collectRadioTracks } from '../public/js/radio-queue.js';

const ALBUM_A = '11111111-1111-4111-8111-111111111111';
const ALBUM_B = '22222222-2222-4222-8222-222222222222';

function track(id, extra = {}) {
  return { id, title: `Faixa ${id}`, ...extra };
}

describe('collectRadioTracks — inclusão (RADIO-01)', () => {
  it('inclui faixa COM track_number válido usando o número', () => {
    const albums = [
      { id: ALBUM_A, title: 'Álbum A', tracks: [track('t1', { trackNumber: 1 }), track('t2', { trackNumber: 2 })] }
    ];
    const out = collectRadioTracks(albums);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ albumId: ALBUM_A, trackId: 't1', trackIndex: 1 });
    expect(out[1]).toMatchObject({ albumId: ALBUM_A, trackId: 't2', trackIndex: 2 });
  });

  it('NÃO descarta faixa sem track_number — usa a posição na tracklist (regressão 336×388)', () => {
    const albums = [
      { id: ALBUM_A, title: 'Álbum A', tracks: [
        track('t1', { trackNumber: 1 }),
        track('t2'), // track_number NULL — antes era descartada
        track('t3', { trackNumber: 3 })
      ] }
    ];
    const out = collectRadioTracks(albums);
    expect(out).toHaveLength(3);
    expect(out[1].trackId).toBe('t2');
    expect(out[1].trackIndex).toBe(1); // posição no array (0-based)
  });

  it('faixa com track_number negativo cai no fallback de posição (não é descartada)', () => {
    const albums = [
      { id: ALBUM_A, tracks: [track('t1', { trackNumber: -5 })] }
    ];
    const out = collectRadioTracks(albums);
    expect(out).toHaveLength(1);
    expect(out[0].trackIndex).toBe(0);
  });

  it('faixa com track_number não-inteiro (string/NaN) também cai no fallback', () => {
    const albums = [
      { id: ALBUM_A, tracks: [track('t1', { trackNumber: 'abc' }), track('t2', { trackNumber: 2.5 })] }
    ];
    const out = collectRadioTracks(albums);
    expect(out).toHaveLength(2);
    expect(out[0].trackIndex).toBe(0);
    expect(out[1].trackIndex).toBe(1);
  });

  it('trackNumber 0 é válido e é preservado', () => {
    const albums = [{ id: ALBUM_A, tracks: [track('t1', { trackNumber: 0 })] }];
    const out = collectRadioTracks(albums);
    expect(out[0].trackIndex).toBe(0);
  });

  it('aceita trackIndex como alternativa quando trackNumber ausente', () => {
    const albums = [{ id: ALBUM_A, tracks: [track('t1', { trackIndex: 7 })] }];
    const out = collectRadioTracks(albums);
    expect(out[0].trackIndex).toBe(7);
  });
});

describe('collectRadioTracks — higiene da fila', () => {
  it('dedupe global por trackId (1ª ocorrência vence)', () => {
    const albums = [
      { id: ALBUM_A, tracks: [track('dup')] },
      { id: ALBUM_B, tracks: [track('dup'), track('outro')] }
    ];
    const out = collectRadioTracks(albums);
    expect(out).toHaveLength(2);
    expect(out[0].albumId).toBe(ALBUM_A);
    expect(out[1].trackId).toBe('outro');
  });

  it('ignora faixa sem id e álbum sem id', () => {
    const albums = [
      { id: null, tracks: [track('x')] },
      { id: ALBUM_A, tracks: [track(null), { title: 'sem id' }, track('ok')] }
    ];
    const out = collectRadioTracks(albums);
    expect(out).toHaveLength(1);
    expect(out[0].trackId).toBe('ok');
  });

  it('álbum sem tracklist contribui com nada (sem explodir)', () => {
    const albums = [
      { id: ALBUM_A, title: 'vazio', tracks: [] },
      { id: ALBUM_B, title: 'sem campo' }
    ];
    expect(collectRadioTracks(albums)).toEqual([]);
  });

  it('entrada não-array devolve [] (defensivo)', () => {
    expect(collectRadioTracks(null)).toEqual([]);
    expect(collectRadioTracks(undefined)).toEqual([]);
    expect(collectRadioTracks('x')).toEqual([]);
  });

  it('usa o resolver customizado (fallback SITE.tracks do site.js)', () => {
    const flat = { [`${ALBUM_A}:1`]: track('f1') };
    const albums = [{ id: ALBUM_A, tracks: [] }];
    const out = collectRadioTracks(albums, (album) =>
      Object.values(flat).filter((t) => t.albumId === album.id)
    );
    expect(out).toHaveLength(0); // flat não tem albumId — resolve via SITE.tracks real
  });

  it('resolver customizado com faixas do fallback: inclui todas', () => {
    const fallbackTracks = [track('f1', { trackNumber: null }), track('f2', { trackNumber: 2 })];
    const albums = [{ id: ALBUM_A, tracks: [] }];
    const out = collectRadioTracks(albums, () => fallbackTracks);
    expect(out).toHaveLength(2);
    expect(out[0].trackIndex).toBe(0); // NULL → posição
    expect(out[1].trackIndex).toBe(2);
  });
});

describe('collectRadioTracks — metadados', () => {
  it('carrega título da faixa e do álbum', () => {
    const albums = [{ id: ALBUM_A, title: 'A Lógica da Consciência', tracks: [track('t1', { title: 'Eu Posso?' })] }];
    const out = collectRadioTracks(albums);
    expect(out[0]).toMatchObject({ title: 'Eu Posso?', albumTitle: 'A Lógica da Consciência' });
  });

  it('título ausente vira "—" sem quebrar', () => {
    const albums = [{ id: ALBUM_A, tracks: [{ id: 't1' }] }];
    const out = collectRadioTracks(albums);
    expect(out[0].title).toBe('—');
    expect(out[0].albumTitle).toBe('');
  });
});
