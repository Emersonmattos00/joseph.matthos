# AUDITORIA TÉCNICA COMPLETA — 06/12/2026

Plataforma Joseph Matthos · Mandato: "Corrija tudo que for identificado como erro
e torne a plataforma pronta para os usuários em geral."

Arquitetura de referência (obrigatória): **Render · Neon PostgreSQL · Upstash
Redis · Cloudflare R2 · Cloudflare (CDN/domínio) · Mercado Pago · domínio
josephmatthos.com.br** (sem Supabase, sem Vercel).

> **REVISÃO 06/12/2026 (decisão do titular):** "Remover B2, pois uso R2
> Cloudflare." A camada de provedor Backblaze B2 introduzida no item F1
> abaixo foi **retirada integralmente** (v7). O armazenamento é e continua
> sendo o **Cloudflare R2**, já em produção. Nenhuma migração de objetos é
> necessária — os dados permanecem onde estão.

---

## 0. Remoção do Backblaze B2 (v7) — ✅ CONCLUÍDA

Aplicada em toda a base, sem mudança de comportamento para o R2:

- `api/_storage.js` **v7**: camada de provedor B2/R2 removida — R2 único.
  Envs lidas: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`
  (aliases `STORAGE_ACCESS_KEY_ID`/`STORAGE_SECRET_ACCESS_KEY`),
  `R2_PUBLIC_BUCKET`/`R2_PRIVATE_BUCKET` (aliases `STORAGE_*_BUCKET`) e
  `STORAGE_PUBLIC_BASE_URL`. `STORAGE_PROVIDER` e todas as envs `B2_*` foram
  descontinuadas — envs presentes são simplesmente ignoradas (testes cobrem isso).
- `api/_boot-check.js`: valida o bloco R2 completo e **exige buckets
  público ≠ privado** (o áudio completo nunca pode estar no bucket público).
- `render.yaml` e `.env.example`: bloco B2 substituído pelo bloco R2.
- `server.js`: CSP sem `*.backblazeb2.com` (img/media/connect-src);
  comentários atualizados para "Render+R2".
- Painel admin (`backup.js`, `albums.js`, `miniplayer.js`): textos e hosts
  de mídia sem Backblaze; cards de dashboard mostram "Cloudflare R2".
- `public/sw.js`, `api/stream.js`: comentários neutros (R2/Cloudflare).
- `public/politica-privacidade.html`: operadores LGPD atualizados —
  **Backblaze → Cloudflare R2** (versão legal 1.4 → 1.5, 06/12/2026).
- **7 scripts exclusivos de B2 excluídos**: `b2-list.js`, `validate-b2.js`,
  `listar-b2.js`, `renomear-favela-b2.js`, `scripts/b2-list.js`,
  `scripts/import-b2.js`, `scripts/link-b2-tracks.js`.
- **23 scripts de manutenção migrados** de envs `B2_*`/endpoints
  `*.backblazeb2.com` para envs `R2_*`/endpoint
  `https://<account>.r2.cloudflarestorage.com`.
- `tests/storage.test.js` reescrito para R2 único — inclui teste que garante
  que envs `B2_*` presentes NÃO configuram o provedor.

---

## 1. Achados validados e CORRIGIDOS nesta auditoria

### F1 — Divergência B2 × R2 (achado nº 1) ✅ RESOLVIDO — R2 PERMANECEU
`api/_storage.js` era R2-exclusivo (v5). O v6 chegou a implementar camada de
provedor B2+R2, mas, por decisão do titular ("uso R2 Cloudflare"), o **v7
removeu o B2** e consolidou o R2 como provedor único:
- Config exclusivamente por envs `R2_*` (com aliases genéricos `STORAGE_*`):
  `R2_ACCOUNT_ID` (32 hex), `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
  `R2_PUBLIC_BUCKET`, `R2_PRIVATE_BUCKET` (obrigatório diferente do público),
  `STORAGE_PUBLIC_BASE_URL` (domínio Cloudflare na frente do bucket).
- Endpoint S3 sempre derivado da conta: `https://<id>.r2.cloudflarestorage.com`.
- Proteção premium preservada: áudio completo só sai por **URL assinada**
  (`getPlaybackUrl` → S3 SigV4 contra o R2 privado), quarentena/promoção
  atômica, MIME/ext/assinatura mágica inalterados.
- **Prefixos default alinhados ao layout REAL** do catálogo (388 faixas):
  `images/` / `previews/` / `premium/`.
- Sem env, o CDN público cai no domínio `r2.dev` padrão do bucket
  (`pub-9eaf…r2.dev`) — comportamento histórico do R2 preservado.
- Testes reescritos para o provedor único (23 testes de storage).

### F2 — Resquícios Supabase/Vercel (achado nº 2) ✅ CORRIGIDO
- `vercel.json` **removido** (o Render não o lê; políticas migradas ao Express).
- `.env.example` reescrito do zero: Supabase removido; matriz real
  (DATABASE_URL, JWT, ADMIN, R2, Upstash, MP, Resend, APP_URL/ALLOWED_ORIGINS).
- README.md reescrito com a arquitetura oficial.
- SEO do `public/index.html` (og/twitter/schema.org + canonical) →
  `https://josephmatthos.com.br`.
- Mensagens/comentários de `stream.js`, `admin.js`, `health.js`, `backup.js`
  neutralizados (Render/R2).
- Residual intencional: `api/_lib.js` mantém leitura defensiva de
  `x-vercel-forwarded-for` (só confiável com `VERCEL=1`; em Render usa
  `TRUST_X_REAL_IP`) — lógica de segurança, não dependência. `package-lock.json`
  cita `@vercel/postgres` apenas como *optional peer* declarado pelo
  `drizzle-orm` — não é dependência do projeto.

### F3 — Plano Free do Render (achado nº 3) ✅ AJUSTADO (decisão de conta)
`render.yaml`: `plan: starter` (com comentário) + `healthCheckPath: /api/health`.
⚠️ Ação do usuário: confirmar a assinatura do plano no painel Render (mudança
de plano é cobrança — não pode ser aplicada por código).

### F4 — Variáveis de ambiente (achado nº 4) ✅ CORRIGIDO
- `.env.example` = matriz única (obrigatórias/recomendadas/opcionais).
- **NOVO `api/_boot-check.js`**: relatório completo no boot (`[boot-check]`),
  marca `FALTANDO [PROD]` em produção, sem derrubar o servidor (filosofia DB-01).
- `render.yaml` alinhado (R2, `APP_URL=https://josephmatthos.com.br`,
  `ALLOWED_ORIGINS` com domínio oficial + www + onrender).

### F5 — Segurança HTTP (achado nº 5) ✅ CORRIGIDO
`server.js` agora aplica diretamente no Express:
- **CSP** completa (AdSense pós-consentimento, Google Fonts, Mercado Pago,
  mídia R2/Cloudflare/Worker `cdn`, `frame-ancestors 'self'`,
  `object-src 'none'`, `upgrade-insecure-requests`).
- **HSTS** (produção), **Permissions-Policy** (câmera/mic/geoloc bloqueados),
  **COOP** `same-origin-allow-popups` (não quebra checkout MP), X-Frame-Options,
  Referrer-Policy.
- Cache de estáticos: CSS/JS 5min, imagens 1 dia, HTML/SW `no-cache`.

### F6 — SEO/domínio (achado nº 6) ✅ CORRIGIDO
`index.html` + `termos-uso.html` + `politica-privacidade.html` →
`josephmatthos.com.br` (canonical incluído no index; era ausente).
Legal: versão 1.5, 06/12/2026, LGPD/M-05 revisados (operadores de mídia =
Cloudflare R2 + CDN Cloudflare).

### F7 — Painel administrativo (achado nº 7) ✅ REVISADO
Revisão estática: sessão HMAC 4h (`__Host-jm_admin`, SameSite=Strict),
CSRF por origem em métodos mutantes, rate limit de login (5/15min),
auditoria de ações, uploads por quarentena+promoção. Melhorias aplicadas:
- hosts de mídia do painel ampliados (R2/Cloudflare) + **base CDN sincronizada
  com o backend** (`storage-config` → `STORAGE_PUBLIC_BASE_URL`);
- mensagens de validação de caminho sem referência a r2.dev.

### F8 — Pagamentos (achado nº 8) ✅ REVISADO (estático)
`api/payments.js` contém os mecanismos exigidos: assinatura HMAC do webhook
(`x-signature` + `timingSafeEqual`), idempotência (chaves com escopo +
`IDEMPOTENCY_CONFLICT`/`IDEMPOTENCY_KEY_REUSED`), detecção de valor divergente
registrada em `payments_events`, lease de webhook (migration 0007), liberação/
bloqueio por assinatura/aluguel ativo em `/api/stream` (decisão no servidor).
Testes ao vivo com Mercado Pago exigem credenciais reais (não executável no
sandbox) — não foi declarado aprovado sem evidência.

### F9 — Inicialização/disponibilidade (achado nº 9) ✅ CORRIGIDO
- **Service Worker nunca era registrado** — registro adicionado em
  `index.html` e `player.html` (idempotente, https-only, ignora localhost);
  `CACHE_VERSION` → `jm-v32` e `site.js?v=1011`.
- **BUG CRÍTICO NOVO ENCONTRADO**: `/api/health` respondia 404 — o módulo
  `health.js` nunca foi montado no Express. Como o `render.yaml` usa esse
  path como health check, o Render reiniciaria o serviço em loop. Corrigido
  (`apiFiles = ['health', …]`).
- `api/_runtime-guard.js` v2: em processo persistente (Render), exceção fatal
  encerra o processo de forma controlada (restart limpo) e
  `unhandledRejection` tem válvula de segurança (>10/60s → restart).

### Bugs herdados da sessão
- **Alugar/Assinar → index**: binding global de `[data-action]` já presente
  (jm-v31); confirmado no código (delegação em `document` + handlers).
- **Preços por faixa incoerentes**: preços vivem só no banco (`plans`,
  `rental_products`); `config.js` não tem preços; fallback sem preço +
  banner de indisponibilidade (CAT-07). Nenhuma ação adicional necessária.
- **Delays**: já tratados em trabalhos anteriores (consultas paralelas +
  micro-cache 45s em `/api/public`, sonda de storage cacheada, cache /js
  5min, admin sob demanda) — mantidos.

## 2. Catálogo (388 músicas completas)
- A listagem de `/api/public` NÃO inclui letras (só `?track=` individual) —
  payload leve; hipótese de payload gigante descartada.
- Falha de catálogo em produção = ambiente/config (ver `/api/health` e o
  relatório `[boot-check]` nos logs do Render).

## 3. Testes
- `npm test` → **125/125 aprovados** (utils, storage v7 R2-único, boot smoke)
  após a remoção do B2.
- Servidor subiu em sandbox; `/`, `/sw.js`, `/termos-uso.html`,
  `/api/health` e 404 de API inexistente verificados por HTTP real.

## 4. O que só VOCÊ pode validar (depende de credenciais/conta)
1. Plano do Render (starter/standard) e redeploy com as envs do `render.yaml`.
2. `DATABASE_URL` de produção no ambiente **Production** do Render.
3. Credenciais R2 reais (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
   `R2_SECRET_ACCESS_KEY`, `R2_PUBLIC_BUCKET`, `R2_PRIVATE_BUCKET`) +
   domínio público (`STORAGE_PUBLIC_BASE_URL`).
4. Tokens Mercado Pago de produção + webhook configurado no painel MP.
5. Testes de aceitação com pagamentos reais (aluguel aprovado/recusado,
   renovação, estorno).

## 5. Arquivos alterados nesta auditoria
server.js · api/_storage.js (v7 R2-único) · api/_boot-check.js ·
api/_runtime-guard.js · api/stream.js · api/admin.js · api/health.js ·
render.yaml · .env.example · README.md · vercel.json (removido) ·
public/index.html · public/player.html · public/sw.js · public/js/site.js ·
public/js/admin/miniplayer.js · public/js/admin/editors/albums.js ·
public/js/admin/backup.js · public/politica-privacidade.html (v1.5) ·
public/termos-uso.html · tests/storage.test.js (R2 único) · tests/utils.test.js ·
23 scripts de manutenção (envs B2_*→R2_*) · 7 scripts B2 excluídos
(b2-list, validate-b2, listar-b2, renomear-favela-b2, scripts/b2-list,
scripts/import-b2, scripts/link-b2-tracks)

Nenhum dado de produção foi tocado; nenhuma migration executada; nenhum
objeto/registro alterado.

## 6. RADIO-01 (06/12/2026 — complemento): "rádio lista 336 × discografia tem 388"
**Relato:** a listagem total de músicas da rádio era 336, divergindo dos 388
áudios completos (52 faixas fora da fila).

**Cadeia de dados mapeada:** Neon `tracks` → `/api/public` (portão 1:
`status='PUBLISHED'`; portão 2: álbum `published=true`, faixa não-órfã) →
fila da rádio. No index havia ainda o portão 3: `collectAllTracks()`
DESCARTAVA toda faixa sem `track_number` válido — e faixas importadas em
massa nasceram com `track_number NULL` (o schema não obriga o campo;
`src/schema.js`: `track_number integer` nullable).

**Correções aplicadas (código):**
- `public/js/radio-queue.js` (NOVO): coletor canônico e puro da fila —
  faixa sem `track_number` NÃO é mais descartada; recebe a posição na
  tracklist do álbum (ordem determinística da própria API). Dedupe por id.
- `public/js/site.js`: `collectAllTracks()` delega ao coletor canônico
  (importado do novo módulo). Reprodução continua resolvendo por trackId.
- `api/public.js`: payload do catálogo passa a carregar `counts: {albums,
  tracks}` + `build: '2026-12-06.1'` — abrir `/api/public` mostra na hora
  quantas faixas o site está recebendo (transparência 388 × 336).
- `public/sw.js`: CACHE_VERSION `jm-v32` → `jm-v33` (invalidar cache dos
  visitantes); `public/index.html`: `site.js?v=1012`.

**Dados (só no ambiente com a DATABASE_URL real):**
- `diagnostico-radio.js` (NOVO): relatório nominal faixa a faixa com o
  motivo da exclusão (rascunho / álbum oculto / órfã / sem áudio) +
  contagem que a rádio DEVE listar. Somente leitura por padrão.
  - `--corrigir-numeros`: preenche apenas `track_number NULL` (MAX+1 por
    álbum, ordem created_at/id, transação + advisory lock; nunca toca em
    número existente).
  - `--publicar-faixas`: publica rascunhos SOMENTE dentro de álbum já
    publicado (álbum oculto continua oculto → `publicar-catalogo.js --fix`).
  - `--esperado=388`: veredito direto contra o total real.

**Testes:** `tests/radio-queue.test.js` (NOVO, 14 casos — regressão trava a
regra "faixa sem número nunca sai da fila"). Suíte: **139/139 aprovados**.

**Validação pós-deploy:** 1) rodar `node diagnostico-radio.js --esperado=388`
e seguir os remédios sugeridos; 2) abrir `/api/public` e conferir
`counts.tracks = 388` e `build = 2026-12-06.1`; 3) no site, recarregar com
cache limpo e conferir a fila da rádio com o total completo.

---

## 7. Complemento da auditoria completíssima (07/12/2026)

Segunda passagem integral ("auditoria completíssima corrigindo erros para
deixar pronto para os usuários"), confirmando a decisão do titular de
07/12: **"não uso mais Backblaze B2 — imagens, áudios completos e prévias
estão no Cloudflare R2 — nem o Supabase."**

### 7.1 Resíduos B2/Supabase/Vercel eliminados (2ª varredura)
Nesta cópia de trabalho o snapshot anterior havia **reintroduzido** dois
resíduos; ambos eliminados de novo e re-verificados:
- `vercel.json` **excluído novamente** — o arquivo morto trazia a CSP ANTIGA,
  liberando `*.backblazeb2.com`, `*.supabase.co`, `*.supabase.in` e
  `vercel.live`. Perigoso: qualquer deploy acidental na Vercel reviveria
  essas origens. As políticas vivem no Express (`server.js`).
- **7 scripts de migração B2 excluídos novamente**: `b2-list.js`,
  `listar-b2.js`, `validate-b2.js`, `renomear-favela-b2.js`,
  `scripts/import-b2.js`, `scripts/b2-list.js`, `scripts/link-b2-tracks.js`.
  Eram ferramentas descartáveis de migração, liam envs `B2_*` e nenhum
  módulo os importa.
- Varredura final: **zero referência operacional** a B2/Backblaze/Supabase
  no repo. As únicas ocorrências restantes são intencionais — comentário
  histórico em `server.js`, docs (`AUDITORIA`, `LEIA-ME-REMOCAO-B2.txt`,
  `README.md`) e o teste de regressão de `tests/storage.test.js` que
  garante que envs `B2_*` presentes NÃO configuram o provedor.
- `package.json`: sem dependências B2/Supabase/Vercel; scripts npm íntegros.
- 23 scripts de manutenção: confirmados 100% em envs `R2_*`/endpoint
  `<account>.r2.cloudflarestorage.com` (nenhuma env `B2_*` lida).

### 7.2 SE-01 (NOVO) — `/robots.txt`, `/sitemap.xml` e `/ads.txt` davam 404 ✅ CORRIGIDO
Teste de fumaça com servidor real revelou que a whitelist de estáticos do
`server.js` não incluía arquivos de raiz: **o `/ads.txt` do AdSense JAMÁS
foi servido** (404 desde sempre) e não havia robots/sitemap no projeto.
- `public/robots.txt` (NOVO): bloqueia `/api/`, `/*?admin` (painel embutido)
  e `/offline.html`; CSS/JS liberados para renderização; declara o sitemap.
- `public/sitemap.xml` (NOVO): `/`, `/player.html`, `/termos-uso.html`,
  `/politica-privacidade.html` — domínio `josephmatthos.com.br`.
- `server.js` `isPublicPath()`: `/robots.txt`, `/sitemap.xml` e `/ads.txt`
  adicionados à whitelist. Verificado por HTTP real: **200 nos três**.
- Impacto direto: indexação do Google e verificação do AdSense passam a
  funcionar em produção.

### 7.3 Consistência de preços (herança "preços por faixa incoerentes") ✅ DOCUMENTAÇÃO CORRIGIDA
A fonte de verdade já era única (tabelas `plans` + `rental_products` do
painel, servidas por `/api/public` como `plans[]`/`rentalPlans[]` — UP-04).
O resíduo era documental: `config.js` ainda citava envs `RENTAL_PRICE_*`
que não existem. Comentários atualizados; `.env.example` já estava correto
("preços NÃO moram em envs"). Front continua sem preço no fallback
(CAT-07: fallback sem preço + banner de indisponibilidade).

### 7.4 Verificações positivas (sem alteração necessária)
- **Upstash Redis integrado**: rate limiting (`auth.js`/`_lib.js`),
  cache de planos (`_lib.js`) e `api/_cache.js` — item "atraso/desempenho"
  já implementado; render.yaml declara as duas envs.
- **Alugar/Assinar → index**: já corrigido (AUD-01, jm-v31) — binding
  global `[data-action]` confirmado em `site.js` (delegação no `document`).
- `server.js`: CSP sem B2/Supabase/Vercel (**confirmada por HTTP real**),
  HSTS em produção, COOP, Permissions-Policy, limites de payload,
  API-fail-soft (503 por endpoint), shutdown gracioso com pool Neon,
  `/api/health` operacional (healthCheckPath do Render).
- `render.yaml`: plano starter, envs completas (Neon, R2, Upstash, MP,
  Resend), `APP_URL`/`ALLOWED_ORIGINS` no domínio oficial.
- Legal: `politica-privacidade.html` v1.5 + `termos-uso.html` (LGPD,
  operadores = Cloudflare R2 + CDN Cloudflare).
- SEO do `index.html`: canonical/og/twitter/schema.org em
  `josephmatthos.com.br`; `ads.txt` com o pub-id correto.

### 7.5 Testes e validação
- `npm test` → **139/139 aprovados** (boot smoke, radio-queue 14, storage 23, utils).
- Smoke test HTTP real (NODE_ENV=production): `/api/health` ok,
  `/robots.txt` 200, `/sitemap.xml` 200, `/ads.txt` 200,
  CSP sem backblazeb2/supabase/vercel, 404 JSON para API inexistente.

### 7.6 Pendências que dependem do titular (inalteradas — seção 4)
1. Plano Render (starter/standard) + redeploy com envs reais.
2. Rodar `node diagnostico-radio.js --esperado=388` na DATABASE_URL de
   produção (e remédios, se preciso) — fila da rádio 388.
3. Credenciais R2/MP/Resend reais + webhook Mercado Pago no painel.
4. Testes de aceitação com pagamento real (aluguel/assinatura).

**Nenhum dado de produção foi tocado; nenhuma migration executada.**

## 8. Quebras em produção — "não loga, não acessa os dados e nem entra no painel" (07/12/2026)

Relato do titular com screenshot do DevTools: `josephmatthos.vercel.app/?admin`,
`/api/public` e `/api/auth` respondendo **500**, e console com
`SyntaxError: Unexpected token '<'` (admin:724, login:1938) e
"HTTP 500 ao carregar catálogo" (site.js:528).

### 8.1 Diagnóstico pelo ar (evidência real do deploy ao vivo)
- `GET /api/health` retornou JSON saudável com **timestamp 2026-12-04T16:21Z**
  — resposta de 3 dias atrás preservada em cache de CDN, provando que
  (a) o deploy de produção é uma versão **antiga** e (b) o header
  `Cache-Control: no-store` das APIs **não estava ativo** naquele deploy.
- Com cache-buster (`?t=...`), `/api/health`, `/api/public` e `/api/auth`
  retornam hoje a página HTML de erro da própria Vercel:
  **`500 FUNCTION_INVOCATION_FAILED`** — é esse HTML que o `res.json()`
  do frontend tenta parsear → `Unexpected token '<'`.
- **Todas** as 6 funções (`health` inclusa) morrem: a falha é de runtime do
  deploy antigo (rejeições não tratadas matam a função — exatamente a classe
  de falha que o RG-01 de `api/_runtime-guard.js` documenta e cobre), não um
  bug do código atual.

### 8.2 Prova de que o código atual está íntegro
- **Simulação serverless local** (invocação real de cada `api/*.js` como a
  Vercel faz): com **nenhuma env** e com envs fake — as 6 APIs respondem
  **SEMPRE JSON** (200/404/405/500/503), nunca crasham, nunca retornam HTML.
- `npm test` → **139/139**; smoke HTTP do `server.js` → **11/11**
  (health, public, login POST, admin session, robots/sitemap/ads, no-store).
- `checkOrigin` (CSRF) aceita same-origin por design (Origin === Host) — o
  login no domínio `josephmatthos.vercel.app` não é bloqueado.

### 8.3 Decisão arquitetural corrigida: `vercel.json` VOLTOU — agora correto
A produção real do titular **é a Vercel** (`josephmatthos.vercel.app`), como
o screenshot prova. Excluir o `vercel.json` (sessões anteriores) era errado
para esse alvo: sem ele não há headers de segurança/cache para os estáticos
nem `no-store` para `/api/*`. O arquivo foi **recriado e corrigido**:
- **CSP idêntica à do `server.js`** — só Cloudflare R2
  (`*.r2.dev`, `*.r2.cloudflarestorage.com`, `cdn.josephmatthos.com.br`,
  worker `josephmatthos-cdn.emerson-mattos00.workers.dev`) + AdSense +
  Mercado Pago + Google Fonts. **Zero** `backblazeb2`, `supabase`,
  `vercel.live` (validado programaticamente).
- `Cache-Control: no-store` em `/api/(.*)` — impede o CDN de congelar
  respostas de API (causa do `/api/health` de 3 dias atrás).
- `X-Frame-Options: SAMEORIGIN` (unificado com o Express; antes DENY),
  HSTS, COOP, Permissions-Policy, cache de css/js/img alinhado.
- Rewrite identidade `/api/(.*) → /api/$1` removido (no-op que só enganava).
- `sw.js` do site NÃO intercepta `/api/*` (verificado — nunca cacheou API).

### 8.4 Limpeza repetida (resíduos re-surgidos via sync do snapshot)
`b2-list.js`, `listar-b2.js`, `validate-b2.js`, `renomear-favela-b2.js`,
`scripts/import-b2.js`, `scripts/b2-list.js`, `scripts/link-b2-tracks.js`
**excluídos de novo**. `vercel.json` e `package.json` validados JSON/R2-only.
`.env.example`: `ALLOWED_ORIGINS` agora inclui `https://josephmatthos.vercel.app`
(explicitamente documentado que same-origin já é aceito).

### 8.5 Ação obrigatória do titular (única forma de tirar o ar)
**Fazer redeploy do código atual para a Vercel** — o deploy de produção está
rodando uma versão anterior a todas as correções de resiliência (DB-01, RG-01,
S-09, CAT-05). O código atual responde JSON em TODOS os caminhos de falha;
o antigo não. Checklist completo em `LEIA-ME-FUNCIONAMENTO-2026-12-07.txt`:
envs exigidas na Vercel, ordem do deploy e verificação pós-deploy
(`/api/health` com timestamp fresco, login, painel, catálogo).

**Nenhum dado de produção foi tocado; nenhuma migration executada.**

## 9. Segunda rodada (07/12/2026): 5 bugs reais encontrados e corrigidos no código atual

A continuação da auditoria (mesmo dia, após novo relato "deu ruim" com
screenshot de `500 FUNCTION_INVOCATION_FAILED` em `/api/health`) partiu da
premissa correta da seção 8 — **o deploy ao vivo é código antigo** — mas
provou que o código atual ainda tinha **falhas próprias de diagnóstico**,
todas reprodutíveis localmente e agora corrigidas:

### 9.1 BUG GRAVE — `try { return handleX(...) }` sem `await` (api/admin.js)
O dispatch do `/api/admin` chamava os handlers com `return handleX(...)`
**sem `await`**. Um `try/catch` **não captura a rejection de uma promise
retornada sem await** — toda exceção async escapava do catch do dispatch e
caía no `runWithGuard` (RG-01), que responde **500 genérico**.
Consequência prática: **TODA ação do painel** (users/sales/albums/tracks/
upload/…) respondia `500 "Erro interno"` quando o banco não responde —
incluindo o caso `DATABASE_NOT_CONFIGURED` (env ausente), que deveria ser
503 claro. Foi exatamente isso que o smoke test capturou: login do painel
200 OK, mas `?action=users` com sessão válida → 500.
**Fix**: `await` em todos os ~30 handlers do switch + comentário didático
no código explicando o porquê.

### 9.2 `DATABASE_NOT_CONFIGURED` não era reconhecido → 500 em vez de 503
O stub de degradação do `_db.js` (DB-01) lança `code=DATABASE_NOT_CONFIGURED`
quando `DATABASE_URL` está ausente/inválida. Os catches de:
- `api/auth.js` (`isDbUnavailable`) — login/cadastro/refresh;
- `api/admin.js` (dispatch catch);
- `api/stream.js` (busca de faixa);
- `api/payments.js` (catch externo);
não reconheciam esse código e respondiam **500 genérico** — o usuário via
"Erro interno" sem saber que era configuração ausente (a mesma classe de
sintoma relatada: "não acessa os dados").
**Fix**: helper compartilhado `isDbNotConfiguredError()` em `_lib.js`
(percorre cadeia de causes até 5 níveis, pois Drizzle embrulha erros) +
detecção nos 4 pontos acima → agora **503 JSON com mensagem explícita**.

### 9.3 `/api/health` v2 — painel de diagnóstico completo no navegador
Agora responde (sem expor nenhum segredo, apenas booleans):
- `build: '2026-12-07.1'` — carimbo de versão (CAT-05; igual ao `/api/public`):
  abre no navegador e confirma **na hora** se o deploy novo subiu;
- `platform: { vercel, render, node }` — de onde a resposta veio;
- `integrations: { auth (JWT/CORS), admin, storage (R2), cache (Upstash),
  payments (MP), email (Resend) }` — o que está e o que não está configurado;
- `hints: [...]` — **ação concreta em português** para cada item crítico
  ausente (ex.: "JWT_SECRET ausente — sem ele NINGUÉM consegue entrar").
Com isso o checklist do PASSO 2 do LEIA-ME se auto-verifica: o próprio
`/api/health` lista o que falta antes do redeploy.

### 9.4 Carimbo de build atualizado
`api/public.js` (2 ocorrências) e `api/health.js` → **`2026-12-07.1`**.
Referências antigas a `2026-12-06.1` em docs continuam válidas como
"≥ 2026-12-06.1".

### 9.5 Validação desta rodada (tudo automatizado, tudo verde)
- **Boot smoke end-to-end (18/18)** — servidor real `NODE_ENV=production`:
  health v2 (build+integrations), /api/public, estáticos
  (/, robots.txt, sitemap.xml, ads.txt, player.html, admin js), CSP/HSTS/COOP,
  **login do painel E2E** (senha errada → 401; senha correta → 200 +
  cookie `__Host-jm_admin`), endpoint autenticado com cookie → 503 fail-soft,
  sem cookie → 401, login usuário sem DB → **503** (antes 500),
  signup sem DB → 503, API inexistente → 404.
- **Cold-start serverless (13/13)**: cada `api/*.js` importado isoladamente
  com `NODE_ENV=production` e zero envs — nenhum crash (o
  `FUNCTION_INVOCATION_FAILED` é irreproduzível no código atual).
- **`npm test` → 139/139**.

### 9.6 Lição registrada
"Configuração ausente" deve responder **503 com hint**, nunca 500 genérico
— e `try { return asyncFn() }` **não** substitui `try { return await
asyncFn() }`. Os dois juntos produziam o sintoma "não acessa os dados /
não entra no painel" mesmo com código "saudável" no import.

**Nenhum dado de produção foi tocado; nenhuma migration executada.**

## 10. 3ª RODADA (07/12/2026 à tarde) — "corrija de acordo com os erros indicados"

### 10.1 Evidência nova do ar (screenshots do usuário + fetch direto)
- O console do visitante mostra `Erro HTTP 500 ao carregar catálogo.
  [[object Object]]` em `site.js?v=1012` e `GET /api/auth?action=me → 500`.
  O `[[object Object]]` só é possível quando a resposta JSON de erro tem
  `error` como **OBJETO** — formato que **só existia no código antigo**;
  o código atual devolve `error` como **string** (`CATALOG_UNAVAILABLE`).
  Ou seja: **o backend no ar continua sendo uma versão antiga**, mesmo com
  o estático novo (v=1012) já servido.
- A URL de preview `josephmatthos-3go3qp3ap-emersonmatthos00s-projects
  .vercel.app` já responde **404 DEPLOYMENT_NOT_FOUND** (deployment removido).
- Produção `josephmatthos.vercel.app/api/health` responde JSON **congelado
  de 2026-12-04T16:21Z** (sem campo `build` — health.js antigo + cache de CDN,
  pois o `vercel.json` antigo não tinha `no-store` em `/api/*`).
- Produção `josephmatthos.vercel.app/api/public` → **HTML 500
  FUNCTION_INVOCATION_FAILED** (função antiga sem DB-01/RG-01 crashando).

**Conclusão**: o código corrigido (patch-2/v2 de 14:10–14:35) nunca foi
aplicado ao projeto Vercel que gera produção. O sintoma do usuário é 100%
"deploy desatualizado", não bug novo no código atual.

### 10.2 Correções desta rodada (código)
1. **site.js — detecção DEPLOY-STALE (auto-diagnóstico visível)**:
   - `fetchPublicCatalog()` agora analisa o corpo do erro: se a resposta de
     erro não traz carimbo `build` (ou corpo não-JSON, ex.: página HTML da
     Vercel), marca `SITE._backendStale` e avisa no console:
     "Backend em produção está DESATUALIZADO… refaça o deploy do PACOTE
     COMPLETO";
   - `error` recebido como objeto (backend antigo) agora é exibido como JSON
     real no console em vez de `[[object Object]]`;
   - a caixa de erro do catálogo (Lançamentos e Álbuns recentes) mostra um
     parágrafo "Diagnóstico: backend ANTIGO em produção — refaça o deploy"
     quando o flag está ativo. Assim o próximo "deu ruim" já vem com a
     causa escrita na tela, sem depender do console.
2. **`site.js?v=1013` no index.html** — invalida o cache do navegador
   (`Cache-Control: max-age=300 + SWR` já definido no vercel.json).
3. **Service Worker `jm-v33` → `jm-v34`** — o SW faz cache-first de
   `/js/site.js` com `ignoreSearch`; sem o bump, visitante continuaria
   recebendo o site.js antigo mesmo após o deploy.
4. **Carimbo de build → `2026-12-07.2`** em `api/public.js` (2x) e
   `api/health.js` — o `.1` nunca chegou ao ar; conferir `.2` após o deploy
   elimina ambiguidade com pacotes antigos.
5. **scripts/test-serverless-cold-start.js (NOVO, permanente)** — simulador
   da Vercel para CI/manual: limpa `require.cache` (cold start real), injeta
   `req.query/cookies` e `res.status()/json()` (helpers oficiais do runtime
   Node da Vercel, confirmados na documentação) e invoca as 6 funções em 2
   cenários (zero-env e envs-fake). 14/14 JSON sem crash.

### 10.3 Validação desta rodada
- `npm test` → **139/139**;
- Cold-start serverless (script permanente) → **14/14** com status corretos:
  health 200, public 503→200, auth me 401, login 403 (CSRF fail-closed sem
  Origin; navegador real envia Origin same-host → passa), admin 503→401,
  payments 401, stream 503;
- Confirmação documental: runtime Node atual da Vercel injeta `res.status`,
  `res.json`, `req.query`, `req.cookies` — o padrão usado nas APIs é seguro.

### 10.4 Pendência CRÍTICA (não é código — é operação)
O site só volta quando o PROJETO VERCEL compilar o código novo:
substituir o conteúdo do repositório/projeto pelo pacote completo
(`joseph.matthos-DEPLOY-FINAL-2026-12-07.zip`), conferir as envs e
redeploy. Verificação pós-deploy: `/api/health` deve exibir
`"build": "2026-12-07.2"` e `"time"` ATUAL — qualquer coisa diferente
significa que o deploy não aplicou.

**Nenhum dado de produção foi tocado nesta rodada; nenhuma migration executada.**
