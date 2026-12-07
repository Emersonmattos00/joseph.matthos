e-guard.js
'use strict';

/* ============================================================
   api/_runtime-guard.js — RG-01: guarda de runtime (v2)
   ------------------------------------------------------------
   Origem (serverless): painel exibindo "A server error has occurred
   FUNCTION_INVOCATION_FAILED ..." — o processo Node da função Vercel
   morria por rejeição não tratada e a resposta virava erro críptico.

   Dois modos de operação:
   - 'serverless' (default): handlers de processo LOGAM o erro e
     respondem JSON 500 limpo para a invocação pendente; a instância
     é descartada após a invocação, então continuar rodando não piora
     estado.
   - 'persistent' (Render — detectado por process.env.RENDER ou
     RUNTIME_GUARD_MODE=persistent): processo de longa duração. Após
     um uncaughtException fatal o processo NÃO continua operando em
     estado indefinido (ENV-02): responde JSON à requisição pendente,
     encerra de forma controlada e deixa o Render reiniciar o serviço.
     unhandledRejection é logado com válvula de segurança: mais de 10
     rejeições em 60s também encerra o processo (drena memória/estado
     corrompido em vez de operar degradado para sempre).

   runWithGuard() é o wrapper que cada API usa no export: cobre
   throws que escapem dos try/catch internos dos handlers.
   ============================================================ */

const { AsyncLocalStorage } = require('node:async_hooks');

const als = new AsyncLocalStorage();
let installed = false;

// ENV-02: modo persistente (Render) — exceção fatal encerra o processo.
const PERSISTENT_MODE =
  process.env.RUNTIME_GUARD_MODE === 'persistent' ||
  (Boolean(process.env.RENDER) && process.env.RUNTIME_GUARD_MODE !== 'serverless');

// Válvula de segurança para unhandledRejection em modo persistente.
const REJECTION_WINDOW_MS = 60_000;
const REJECTION_MAX_PER_WINDOW = 10;
let rejectionTimestamps = [];
let fatalExitScheduled = false;

function scheduleFatalExit(reason) {
  if (fatalExitScheduled) return;
  fatalExitScheduled = true;
  console.error(`[runtime-guard] Encerrando processo (motivo: ${reason}). O orquestrador (Render) fará o restart.`);
  // Pequena janela para o log ser enviado e a resposta pendente ser
  // escrita; process.exit não espera o event loop.
  setTimeout(() => process.exit(1), 1000).unref();
}

// Erros do drizzle/Neon chegam embrulhados (DrizzleQueryError → causa pg).
// Sem isso, o log mostra só "Failed query: ..." e esconde o código real.
function describeError(err) {
  const parts = [];
  let current = err;
  for (let depth = 0; current && depth < 5; depth++) {
    const name = current.constructor?.name || 'Error';
    const code = current.code ? ` [code=${current.code}${current.constraint ? ` constraint=${current.constraint}` : ''}]` : '';
    parts.push(`${name}${code}: ${String(current.message || '').slice(0, 300)}`);
    current = current.cause;
  }
  return parts.join('\n  ← causa: ');
}

function respondSafe(res) {
  try {
    if (!res || res.writableEnded) return;
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify({ ok: false, error: 'Erro interno do servidor (detalhe registrado nos logs).' }));
  } catch { /* resposta já encerrada — nada a fazer */ }
}

function install(tag) {
  if (installed) return;
  installed = true;

  process.on('unhandledRejection', (reason) => {
    console.error(`[runtime-guard:${tag}] unhandledRejection:\n`, describeError(reason), '\n', reason?.stack || '');
    respondSafe(als.getStore()?.res);
    if (PERSISTENT_MODE) {
      const now = Date.now();
      rejectionTimestamps = rejectionTimestamps.filter((t) => now - t < REJECTION_WINDOW_MS);
      rejectionTimestamps.push(now);
      if (rejectionTimestamps.length > REJECTION_MAX_PER_WINDOW) {
        scheduleFatalExit(`mais de ${REJECTION_MAX_PER_WINDOW} unhandledRejection em ${REJECTION_WINDOW_MS / 1000}s`);
      }
    }
  });

  process.on('uncaughtException', (err) => {
    console.error(`[runtime-guard:${tag}] uncaughtException:\n`, describeError(err), '\n', err?.stack || '');
    respondSafe(als.getStore()?.res);
    if (PERSISTENT_MODE) scheduleFatalExit('uncaughtException fatal');
  });
}

// Executa o handler da API dentro do contexto guardado; qualquer
// falha síncrona/async vira JSON 500 em vez de derrubar a função.
async function runWithGuard(tag, req, res, fn) {
  install(tag);
  try {
    return await als.run({ req, res }, fn);
  } catch (err) {
    console.error(`[runtime-guard:${tag}] exceção de topo:\n`, describeError(err), '\n', err?.stack || '');
    respondSafe(res);
  }
}

module.exports = { runWithGuard, describeError };
