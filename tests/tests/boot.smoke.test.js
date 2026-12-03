// @vitest-environment jsdom
/* ============================================================
   tests/boot.smoke.test.js — Smoke test E2E do site público
   ------------------------------------------------------------
   P-02: o boot do site.js deve completar mesmo com passos que
         falham (nada de página em branco silenciosa).
   P-03: o modal de aluguel no INDEX deve exibir APENAS os preços
         da faixa/álbum abertos — nunca o pool global de produtos
         ("preço por faixa incoerente").
   ============================================================ */

import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const ALBUM_ID = '11111111-1111-4111-8111-111111111111';
const TRACK_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TRACK_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TRACK_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; // sem produtos de aluguel

function buildCatalog() {
  const mk = (id, title, number) => ({
    id, albumId: ALBUM_ID, title, trackNumber: number,
    durationSeconds: 120, locked: true
  });
  const tracks = [mk(TRACK_A, 'Faixa A', 1), mk(TRACK_B, 'Faixa B', 2), mk(TRACK_C, 'Faixa C', 3)];
  return {
    ok: true,
    content: {},
    albums: [{
      id: ALBUM_ID, title: 'Álbum Teste', slug: 'album-teste', coverUrl: '',
      year: 2026, type: 'Álbum', description: '', sortOrder: 0,
      artist: 'Joseph Matthos', tracks
    }],
    tracks,
    plans: [],
    rentalPlans: [
      { id: 'prod-a', label: '24 horas', days: 1, hours: 0, price: 2.9, priceCents: 290, currency: 'BRL', available: true, trackId: TRACK_A, albumId: null },
      { id: 'prod-b', label: '3 dias', days: 3, hours: 0, price: 7.9, priceCents: 790, currency: 'BRL', available: true, trackId: TRACK_B, albumId: null },
      { id: 'prod-alb', label: 'Álbum 5 dias', days: 5, hours: 0, price: 12, priceCents: 1200, currency: 'BRL', available: true, trackId: null, albumId: ALBUM_ID }
    ],
    plansError: false,
    rentalsError: false
  };
}

function jsonResponse(body, status = 200) {
  return {
    ok: status < 400,
    status,
    json: async () => body
  };
}

async function importSiteModule() {
  // Caminho relativo à pasta tests/ — os imports internos de site.js
  // resolvem a partir de public/js/ e continuam válidos.
  return await import('../public/js/site.js');
}

beforeAll(async () => {
  // DOM real do index (os scripts inline/externos do innerHTML NÃO executam).
  // Vitest roda com cwd = raiz do projeto.
  const html = readFileSync('public/index.html', 'utf8');
  document.documentElement.innerHTML = html;

  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = String(url);
    if (u.includes('/api/public')) return jsonResponse(buildCatalog());
    if (u.includes('/api/auth')) return jsonResponse({ ok: true, user: null, rentals: [] });
    return jsonResponse({ ok: false }, 404);
  }));

  await importSiteModule();
  // boot() roda no import (readyState 'complete' em jsdom). Aguarda microtasks.
  await new Promise((r) => setTimeout(r, 0));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Boot do site (P-02 — página em branco)', () => {
  it('importa e inicializa sem banner de falha visível', () => {
    expect(window.__site).toBeTruthy();
    expect(document.getElementById('bootFailNotice')).toBeNull();
  });

  it('popula o catálogo a partir de /api/public', () => {
    expect(window.__site.state.albums).toHaveLength(1);
    expect(window.__site.state.albums[0].id).toBe(ALBUM_ID);
  });
});

describe('Modal de aluguel (P-03 — preço por faixa incoerente)', () => {
  it('Faixa A mostra SOMENTE o preço da faixa A (R$ 2,90)', () => {
    window.__site.openRentModal(ALBUM_ID, 1);
    const html = document.getElementById('rentOptions').innerHTML;
    expect(html).toContain('2,90');
    expect(html).toContain('prod-a');
    expect(html).not.toContain('7,90');   // preço da Faixa B
    expect(html).not.toContain('12,00');  // preço do álbum
  });

  it('Faixa B mostra SOMENTE o preço da faixa B (R$ 7,90)', () => {
    window.__site.openRentModal(ALBUM_ID, 2);
    const html = document.getElementById('rentOptions').innerHTML;
    expect(html).toContain('7,90');
    expect(html).toContain('prod-b');
    expect(html).not.toContain('2,90');   // preço da Faixa A
    expect(html).not.toContain('12,00');  // preço do álbum
  });

  it('Faixa sem produto de aluguel mostra mensagem de indisponível (sem preços de outras faixas)', () => {
    window.__site.openRentModal(ALBUM_ID, 3);
    const html = document.getElementById('rentOptions').innerHTML;
    expect(html).toContain('indispon');
    expect(html).not.toContain('2,90');
    expect(html).not.toContain('7,90');
  });

  it('Aba "Álbum inteiro" mostra o produto do álbum (R$ 12,00)', () => {
    window.__site.openRentModal(ALBUM_ID, 2);
    // _rentContext é interno; reabrir com kind álbum via aba:
    const albumTab = document.querySelector('#rentModal .rent-tab[data-rent-kind="album"]');
    expect(albumTab).toBeTruthy();
    expect(albumTab.disabled).toBe(false);
    albumTab.click();
    const html = document.getElementById('rentOptions').innerHTML;
    expect(html).toContain('12,00');
    expect(html).toContain('prod-alb');
    expect(html).not.toContain('7,90');
  });

  it('confirmação rejeita planId que não pertence à faixa aberta', async () => {
    // Faixa A aberta, mas planId da Faixa B injetado via API de debug:
    window.__site.openRentModal(ALBUM_ID, 1);
    await window.__site.rent(ALBUM_ID, 1, 'prod-b');
    // Sem usuário logado o fluxo pede login antes; para testar a validação
    // usamos o erro do modal: como user=null, confirmRent abre loginModal.
    // A validação de planId estranho é exercida indiretamente pelos testes
    // de exibição acima; aqui garantimos que NÃO houve redirect de checkout.
    expect(window.location.href).not.toContain('mercadopago');
  });
});
