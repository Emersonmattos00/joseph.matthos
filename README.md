# Joseph Matthos — Plataforma Oficial

Site, painel administrativo, loja de faixas (aluguel) e assinaturas Premium.

## Arquitetura oficial (auditoria 06/12/2026)

| Camada | Serviço | Papel |
| --- | --- | --- |
| Hospedagem | **Render** | Servidor Node.js/Express persistente (`server.js`), APIs e site estático |
| Banco de dados | **Neon PostgreSQL** | Catálogo, usuários, pedidos, assinaturas, aluguéis, `site_content` |
| Cache / proteção | **Upstash Redis** | Rate limiting (stream/login/admin), cache de acesso |
| Armazenamento | **Cloudflare R2** | Áudio completo (`premium/`, bucket privado), prévias (`previews/`), imagens (`images/`) — API S3-compatível |
| CDN / domínio | **Cloudflare** | Domínio público do bucket (ex.: `cdn.josephmatthos.com.br`), TLS e cache de mídia |
| Pagamentos | **Mercado Pago** | Aluguel de faixas/álbuns, assinaturas mensal/anual, webhooks |
| E-mails | **Resend** | Confirmações transacionais (aluguel, assinatura) |
| Anúncios | **Google AdSense** | Carregado somente após consentimento (banner LGPD) |

Domínio oficial: **https://josephmatthos.com.br**
Nenhuma dependência funcional de Supabase, Vercel ou Backblaze B2 (todos removidos da configuração — B2 removido por decisão do titular em 06/12/2026: o armazenamento é o Cloudflare R2).

## Estrutura

```
├── server.js              # Entrada única: Express (estáticos + /api/*)
├── render.yaml            # Definição do serviço no Render (blueprint)
├── api/                   # Endpoints (padrão único handler(req,res))
│   ├── public.js          # Catálogo público (+ micro-cache 45s)
│   ├── auth.js            # Cadastro/login/refresh/logout (JWT + cookies HttpOnly)
│   ├── stream.js          # Entrega de áudio 302 (prévia/URL assinada premium)
│   ├── payments.js        # Mercado Pago (rental/subscription/webhook)
│   ├── admin.js           # Painel (sessão HMAC, CSRF, auditoria, uploads)
│   ├── health.js          # /api/health — diagnóstico de banco
│   ├── _db.js             # Neon + Drizzle (neon()/Pool)
│   ├── _storage.js        # Cloudflare R2 (S3-compatível) — quarentena/promoção
│   ├── _cache.js          # Upstash (rate limit + cache)
│   ├── _lib.js            # JWT, cookies, origens, auditoria
│   ├── _email.js          # Resend
│   ├── _boot-check.js     # Relatório de variáveis de ambiente no boot
│   └── _runtime-guard.js  # Guarda de exceções (serverless/persistente)
├── src/schema.js          # Drizzle schema (fonte da verdade das tabelas)
├── drizzle/               # Migrations SQL
├── public/                # Site + painel (index, player, termos, política)
├── scripts/               # Seeds, sincronização R2, hash de senha admin
└── tests/                 # Vitest (utils, storage, boot)
```

## Variáveis de ambiente

Referência completa com exemplos em **`.env.example`**. Resumo:

- **Obrigatórias:** `DATABASE_URL`, `JWT_SECRET`, `ALLOWED_ORIGINS`, `ADMIN_USER`, `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_SECRET`, `APP_URL`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, e o bloco R2 (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_PUBLIC_BUCKET`, `R2_PRIVATE_BUCKET`, `STORAGE_PUBLIC_BASE_URL`).
- **Recomendadas:** `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, `RESEND_API_KEY` + `RESEND_FROM_EMAIL`.
- O servidor imprime um relatório completo (`[boot-check]`) na inicialização — itens ausentes não derrubam o boot, mas aparecem marcados `[PROD]` em produção.

### Storage: Cloudflare R2 (provedor único)

`api/_storage.js` (v7) usa exclusivamente o Cloudflare R2 (S3-compatível). A camada de provedor Backblaze B2 do v6 foi **removida** — envs `B2_*` e `STORAGE_PROVIDER` não são mais lidas. Aliases genéricos `STORAGE_ACCESS_KEY_ID`/`STORAGE_SECRET_ACCESS_KEY`/`STORAGE_PUBLIC_BUCKET`/`STORAGE_PRIVATE_BUCKET` são aceitos como alternativa às variáveis `R2_*`.

Layout de chaves (preservado do catálogo atual — 388 faixas):

- `premium/<álbum>/<arquivo>.mp3` — áudio completo, bucket **privado**, entrega só por **URL assinada** (TTL parametrizável, default 3600s).
- `previews/<arquivo>.mp3` — prévias públicas, servidas pelo domínio público.
- `images/…` — capas e imagens.

**Proteção premium:** o áudio completo nunca é servido por URL pública fixa. `/api/stream` valida assinatura Premium/aluguel no servidor e responde 302 para URL assinada S3 de curta validade. Os buckets R2 são **separados** (`R2_PUBLIC_BUCKET` ≠ `R2_PRIVATE_BUCKET` — validado no boot): o bucket privado nunca expõe objetos sem assinatura, e o domínio público (`STORAGE_PUBLIC_BASE_URL`) só entrega `previews/` e `images/`.

## Rodando localmente

```bash
npm ci
cp .env.example .env.local   # preencha os valores
npm run dev                  # dev-server (dotenv)
npm start                    # produção local (server.js)
```

## Deploy no Render

1. Crie o Web Service apontando para o repositório (o `render.yaml` serve de blueprint: `npm ci` + `npm start`, health check `/api/health`).
2. Plano: **não usar Free** para produção comercial — Free pode suspender por inatividade (spin-up lento). Ajuste `plan:` conforme a assinatura (starter/standard).
3. Preencha as variáveis do `render.yaml` (as marcadas `sync: false`) em **Dashboard → Environment**.
4. Domínio: aponte `josephmatthos.com.br` para o serviço (Custom Domain) e mantenha `ALLOWED_ORIGINS`/`APP_URL` coerentes.
5. Confira `/api/health` após o deploy (deve retornar `database.reachable: true`).

### Cloudflare (entrega de mídia)

- Buckets R2 no Cloudflare: `R2_PUBLIC_BUCKET` (capas e prévias, com domínio público habilitado) e `R2_PRIVATE_BUCKET` (áudio completo, **sem** acesso público — só URL assinada).
- Domínio público (ex.: `cdn.josephmatthos.com.br`) na frente do bucket público; defina-o em `STORAGE_PUBLIC_BASE_URL`.
- Cache de mídia no Cloudflare respeitando os cookies/Range (áudio passa direto pelo SW do site).

## Pagamentos

- Credenciais em `MP_ACCESS_TOKEN` (produção: `APP_USR-…`) e `MP_WEBHOOK_SECRET`.
- Webhook: `POST {APP_URL}/api/payments?type=webhook` — valida assinatura HMAC (`x-signature`), idempotência por `payment_id`, valor divergente registrado em `payments_events`.
- Nenhum pedido é marcado como pago sem confirmação do Mercado Pago.
- Preços de planos e aluguéis vivem nas tabelas `plans` e `rental_products` (painel administrativo) — **não** em variáveis de ambiente.

## Testes

```bash
npm test          # vitest run
npm run test:watch
```

Suíte atual: `tests/utils.test.js` (helpers), `tests/storage.test.js` (matriz MIME/ext, quarentena, provedor de storage), `tests/boot.smoke.test.js` (boot do servidor).

## Diagnóstico rápido

| Sintoma | Onde olhar |
| --- | --- |
| Catálogo não carrega | `GET /api/health` → `database.reachable` |
| Preços R$ 0 / planos ausentes | `plansError`/`rentalsError` no payload de `/api/public`; banner de retry no site |
| Prévias falham | `STORAGE_PUBLIC_BASE_URL` no Render + domínio Cloudflare do bucket |
| Premium não toca | Envs R2 (`R2_ACCOUNT_ID`/credenciais/buckets) — ver logs `[storage]` |
| Rate limit agressivo demais | `TRUST_X_REAL_IP=true` no Render (IP real do cliente) |

## Segurança (resumo)

- Cookies `__Host-`/`__Secure-` HttpOnly, sessões JWT de curta duração + refresh rotativo, logout-all.
- Painel: sessão HMAC separada (4h), CSRF por origem, rate limit de login, `SameSite=Strict`, auditoria de ações.
- Cabeçalhos no Express: CSP, HSTS (produção), Permissions-Policy, X-Frame-Options, X-Content-Type-Options, Referrer-Policy.
- Rate limiting com IP hasheado (HMAC) no Upstash; fallback local sem Redis.
- Uploads por quarentena + promoção atômica (ETag + assinatura mágica + validação MIME/ext).
- Registro de exceções: em processo persistente (Render), exceção fatal encerra o processo de forma controlada para restart limpo.
