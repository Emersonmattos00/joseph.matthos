// @vitest-environment node
/* ============================================================
   tests/storage.test.js — Cloudflare R2 (_storage.js v5)
   Substitui a suite antiga (Backblaze B2), que testava uma
   implementação que não existe mais e falhava 5/5.
   ============================================================ */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const STORAGE_PATH = require.resolve('../api/_storage.js');

// _storage memoiza getStorageConfig() no módulo — recarregar por teste
// para que cada cenário de env comece limpo.
function freshStorage() {
  delete require.cache[STORAGE_PATH];
  return require('../api/_storage.js');
}

function setR2Env({
  accountId = 'a'.repeat(32),
  keyId = 'key-id',
  secret = 'secret-key-at-least-16-chars',
  publicBucket = 'jm-public',
  privateBucket = 'jm-private',
  publicBaseUrl = 'https://cdn.example.com'
} = {}) {
  vi.stubEnv('R2_ACCOUNT_ID', accountId);
  vi.stubEnv('R2_ACCESS_KEY_ID', keyId);
  vi.stubEnv('R2_SECRET_ACCESS_KEY', secret);
  vi.stubEnv('R2_PUBLIC_BUCKET', publicBucket);
  vi.stubEnv('R2_PRIVATE_BUCKET', privateBucket);
  vi.stubEnv('R2_PUBLIC_BASE_URL', publicBaseUrl);
}

afterEach(() => {
  vi.unstubAllEnvs();
  delete require.cache[STORAGE_PATH];
});

describe('R2 storage configuration', () => {
  it('exige configuração R2 completa (URL pública obrigatória)', () => {
    vi.stubEnv('R2_ACCOUNT_ID', '');
    vi.stubEnv('R2_ACCESS_KEY_ID', '');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', '');
    vi.stubEnv('R2_PUBLIC_BUCKET', '');
    vi.stubEnv('R2_PRIVATE_BUCKET', '');
    vi.stubEnv('R2_PUBLIC_BASE_URL', '');

    const storage = freshStorage();
    // PC-01: getPublicR2Config() NÃO lança com envs quebradas (não depende
    // mais de getStorageConfig). A validação de configuração acontece nas
    // funções que realmente usam credenciais — getPrefixForKind é a porta
    // síncrona exportada para getStorageConfig().
    expect(() => storage.getPrefixForKind('image')).toThrow('R2_PUBLIC_BASE_URL');
  });

  it('rejeita accountId fora do formato 32-hex e buckets idênticos', () => {
    setR2Env({ accountId: 'not-hex' });
    let storage = freshStorage();
    expect(() => storage.getPrefixForKind('image')).toThrow('R2_ACCOUNT_ID inválido');

    setR2Env({ publicBucket: 'same-bucket', privateBucket: 'same-bucket' });
    storage = freshStorage();
    expect(() => storage.getPrefixForKind('image')).toThrow('diferentes');
  });

  it('rejeita prefixos duplicados e o prefixo reservado "_quarantine"', () => {
    setR2Env();
    vi.stubEnv('R2_PREFIX_IMAGE', 'audio');
    vi.stubEnv('R2_PREFIX_AUDIO', 'audio');
    let storage = freshStorage();
    expect(() => storage.getPrefixForKind('image')).toThrow('distintos');

    vi.stubEnv('R2_PREFIX_IMAGE', 'images');
    vi.stubEnv('R2_PREFIX_AUDIO', '_quarantine');
    storage = freshStorage();
    expect(() => storage.getPrefixForKind('image')).toThrow('_quarantine');
  });

  it('getPublicR2Config expõe só o necessário ao frontend', () => {
    setR2Env();
    const storage = freshStorage();
    const cfg = storage.getPublicR2Config();
    expect(cfg.ok).toBe(true);
    expect(cfg.publicBaseUrl).toBe('https://cdn.example.com');
    expect(cfg.allowedMedia['image'].exts).toContain('webp');
    expect(cfg.directUploadKinds).toEqual(['image']);
    expect(JSON.stringify(cfg)).not.toContain('secret-key');
    expect(JSON.stringify(cfg)).not.toContain('jm-private');
  });
});

describe('URLs públicas', () => {
  it('monta URL pública de imagem codificando segmentos', () => {
    setR2Env();
    const storage = freshStorage();
    const url = storage.getPublicUrl('images/2026_abc.webp');
    expect(url).toBe('https://cdn.example.com/images/2026_abc.webp');
    expect(storage.getPublicUrl('images/album/Capa nova.jpg'))
      .toBe('https://cdn.example.com/images/album/Capa%20nova.jpg');
  });

  it('nega URL pública de quarentena e de áudio privado', () => {
    setR2Env();
    const storage = freshStorage();
    expect(() => storage.getPublicUrl('_quarantine/image/1_x.webp')).toThrow(/quarentena/i);
    expect(() => storage.getPublicUrl('audio/2026_full.mp3')).toThrow(/NOT_PUBLIC|pública/i);
  });
});

describe('inferKindFromKey / buckets', () => {
  it('resolve kinds por prefixo e mantém legado "premium" como audio-full', () => {
    setR2Env();
    const storage = freshStorage();
    expect(storage.inferKindFromKey('images/a.png')).toBe('image');
    expect(storage.inferKindFromKey('preview/a.mp3')).toBe('audio-preview');
    expect(storage.inferKindFromKey('audio/a.mp3')).toBe('audio-full');
    expect(storage.inferKindFromKey('premium/legacy.mp3')).toBe('audio-full');
    expect(() => storage.inferKindFromKey('desconhecido/a.mp3')).toThrow(/Prefixo/);
  });

  it('valida estrutura de quarentena (_quarantine/kind/ts_hex.ext)', () => {
    setR2Env();
    const storage = freshStorage();
    expect(storage.inferKindFromKey('_quarantine/audio-full/1_2.mp3')).toBe('audio-full');
    expect(() => storage.inferKindFromKey('_quarantine/audio-full/a/b.mp3')).toThrow(/estrutura|inválid/i);
    expect(() => storage.inferKindFromKey('_quarantine/xyz/1_2.mp3')).toThrow(/kind/i);
  });

  it('resolveBucket separa público (imagem/preview) e privado (audio-full)', () => {
    setR2Env();
    const storage = freshStorage();
    expect(storage.resolveBucket('image')).toBe('jm-public');
    expect(storage.resolveBucket('audio-preview')).toBe('jm-public');
    expect(storage.resolveBucket('audio-full')).toBe('jm-private');
  });
});

describe('validação de tipos', () => {
  it('rejeita MIME/extensão incompatíveis e extensões não permitidas', () => {
    setR2Env();
    const storage = freshStorage();
    expect(() => storage.validateMimeExtConsistency('image', 'image/jpeg', 'x.png')).toThrow(/incompatível/i);
    expect(() => storage.validateExtForKind('image', 'x.exe')).toThrow(/não permitida/i);
    expect(() => storage.validateMimeExtConsistency('image', 'image/png', 'x.png')).not.toThrow();
  });

  it('bloqueia segmentos de caminho perigosos', () => {
    setR2Env();
    const storage = freshStorage();
    expect(() => storage.validateObjectKey('images/../secret.png')).toThrow(/Segmento/);
    expect(() => storage.validateObjectKey('/absoluto.png')).toThrow(/inválido/);
    expect(storage.validateObjectKey('images/ok.png')).toBe('images/ok.png');
  });
});

describe('URL assinada de upload (quarentena)', () => {
  it('assina PUT para caminho de quarentena sem vazar credenciais', async () => {
    setR2Env();
    const storage = freshStorage();
    const key = storage.buildQuarantinePath('audio-preview', 'mp3');
    expect(key.startsWith('_quarantine/audio-preview/')).toBe(true);

    const signed = await storage.createSignedUploadUrl(key, 'audio/mpeg', 1024, 900);
    expect(signed.bucket).toBe('jm-private'); // B-01: quarentena no privado
    expect(signed.uploadUrl).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(signed.uploadUrl).toContain('X-Amz-Credential=key-id%2F');
    expect(signed.uploadUrl).not.toContain('secret-key-at-least-16-chars');
    expect(signed.uploadUrl).toContain('jm-private');
    expect(signed.uploadUrl).toContain('_quarantine');
  });

  it('rejeita caminho definitivo, tamanho acima do limite e TTL inválido', async () => {
    setR2Env();
    const storage = freshStorage();
    await expect(storage.createSignedUploadUrl('preview/definitivo.mp3', 'audio/mpeg', 1024))
      .rejects.toThrow(/quarentena/i);
    const key = storage.buildQuarantinePath('audio-preview', 'mp3');
    await expect(storage.createSignedUploadUrl(key, 'audio/mpeg', 50 * 1024 * 1024 + 1))
      .rejects.toThrow(/limite/i);
    await expect(storage.createSignedUploadUrl(key, 'audio/mpeg', 1024, 5000))
      .rejects.toThrow(/Prazo/i);
  });
});

describe('getPlaybackUrl (áudio completo)', () => {
  it('rejeita preview e quarentena; aceita audio-full', async () => {
    setR2Env();
    const storage = freshStorage();
    await expect(storage.getPlaybackUrl('preview/x.mp3')).rejects.toThrow(/audio-full/i);
    await expect(storage.getPlaybackUrl('_quarantine/audio-full/x.mp3')).rejects.toThrow(/quarentena/i);
    const url = await storage.getPlaybackUrl('audio/2026_full.mp3', 3600);
    expect(url).toContain('X-Amz-Signature=');
    expect(url).toContain('jm-private');
  });
});

describe('buildPathForKind / buildDefinitivePath', () => {
  it('upload vai para quarentena; definitivo usa prefixo do kind', () => {
    setR2Env();
    const storage = freshStorage();
    const up = storage.buildPathForKind('image', 'capa.PNG');
    expect(up.startsWith('_quarantine/image/')).toBe(true);
    expect(up.endsWith('.png')).toBe(true);

    const def = storage.buildDefinitivePath('image', 'png');
    expect(def.startsWith('images/')).toBe(true);
    expect(def).not.toContain('_quarantine');

    expect(() => storage.buildDefinitivePath('image', 'mp3')).toThrow(/inválid/i);
  });
});
