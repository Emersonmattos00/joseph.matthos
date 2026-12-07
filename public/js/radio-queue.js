/* ============================================================
   js/radio-queue.js — Coletor canônico da fila da Rádio
   ------------------------------------------------------------
   RADIO-01 (06/12/2026 — "a rádio lista 336, mas a discografia
   tem 388 áudios completos"): até hoje havia DOIS coletores de
   faixas com regras diferentes —

     · player.html (js/player.js → buildRadioTracks): aceita toda
       faixa que vier no catálogo;
     · index (js/site.js → collectAllTracks): DESCARTAVA qualquer
       faixa sem track_number válido (inteiro ≥ 0).

   Faixas importadas em massa (sync-musicas.js e afins) nasceram
   com track_number NULL — o schema (src/schema.js) não obriga o
   campo. Resultado: a rádio do index silenciava exatamente essas
   faixas, e a contagem da fila divergia do catálogo real.

   Este módulo é a ÚNICA regra de montagem da fila a partir de
   agora:

     1. Álbum sem id → ignorado;
     2. Faixa sem id → ignorada;
     3. track_number válido → usado como trackIndex;
     4. track_number ausente/negativo/não-inteiro → a faixa NÃO é
        descartada: recebe a própria POSIÇÃO na tracklist do álbum
        (ordem que a API já devolve determinística — igual à do
        painel administrativo);
     5. Dedupe global por trackId (1ª ocorrência vence).

   A função é PURA (sem DOM, sem estado global) para poder ser
   testada em vitest (tests/radio-queue.test.js) e reutilizada por
   site.js e futuramente por player.js.

   A resolução da faixa na hora de TOCAR continua pelo trackId
   (findTrackByIndex prioriza id), então o fallback de índice não
   afeta a reprodução — só garante que nenhuma faixa suma da fila.
   ============================================================ */

'use strict';

/* Resolver padrão: usa a tracklist embutida no álbum
   (formato de /api/public → albums[].tracks). */
function defaultResolveTracks(album) {
  return Array.isArray(album?.tracks) ? album.tracks : [];
}

function isUsableIndex(value) {
  if (value == null) return false;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0;
}

/**
 * Monta a fila completa da rádio a partir da lista de álbuns.
 *
 * @param {Array} albums      Álbuns do catálogo (SITE.albums ou json.albums).
 * @param {Function} [resolveTracks] Opcional: (album) => tracks[] — permite
 *        reusar o fallback de SITE.tracks (site.js resolveAlbumTracks).
 * @returns {Array<{albumId:string, trackId:string, trackIndex:number,
 *                  title:string, albumTitle:string}>}
 */
export function collectRadioTracks(albums, resolveTracks = defaultResolveTracks) {
  const out = [];
  const seen = new Set();

  if (!Array.isArray(albums)) return out;

  for (const album of albums) {
    if (!album || album.id == null) continue;

    const tracks = resolveTracks(album);
    if (!Array.isArray(tracks) || tracks.length === 0) continue;

    for (let position = 0; position < tracks.length; position++) {
      const track = tracks[position];
      if (!track || track.id == null) continue;

      const trackId = String(track.id).trim();
      if (!trackId) continue;

      const rawIndex = track.trackNumber ?? track.trackIndex;

      // RADIO-01: faixa sem track_number continua na rádio.
      // Fallback determinístico: posição na tracklist do álbum.
      const trackIndex = isUsableIndex(rawIndex) ? Number(rawIndex) : position;

      if (seen.has(trackId)) continue;
      seen.add(trackId);

      out.push({
        albumId: String(album.id),
        trackId,
        trackIndex,
        title: track.title || '—',
        albumTitle: album.title || '',
        // R-07 (06/12/2026 — "rádio toca prévias para premium"): transporta a
        // flag projetada pela API (RAD-01) para que o filtro de áudio completo
        // no radio.js FUNCIONE também na fila do index. Ausente (API antiga) =
        // indefinido → radio.js enfileira tudo (comportamento de fallback).
        hasFullAudio: typeof track.hasFullAudio === 'boolean'
          ? track.hasFullAudio
          : undefined
      });
    }
  }

  return out;
}
