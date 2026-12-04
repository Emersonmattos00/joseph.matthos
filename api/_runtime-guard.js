'use strict';

/* ============================================================
   api/_runtime-guard.js — RG-01: guarda de runtime serverless
   ------------------------------------------------------------
   Sintoma tratado: painel exibindo "A server error has occurred
   FUNCTION_INVOCATION_FAILED ..." — o processo Node da função
   Vercel MORRE (rejeição de promise não tratada / exceção
   assíncrona fora de qualquer try, ex.: drop de WebSocket do
   driver Neon em conexão ociosa) e a Vercel responde com o erro
   críptico, sem stack visível nos logs do produto.

   Aqui:
   - Handlers de process.on('unhandledRejection'/'uncaughtException')
     LOGAM o erro real (aparece nos logs da Vercel) e respondem
     JSON 500 limpo para a invocação pendente — o processo não morre.
   - runWithGuard() é o wrapper que cada API (admin/public/auth/
     stream/payments) usa no seu export: cobre também throws que
     escapem dos try/catch internos dos handlers.

   Em serverless a instância é descartada após a invocação; não
   continuar o processo após um uncaughtException fatal não piora
   o estado — e devolver um erro JSON legível é estritamente
   melhor que o FUNCTION_INVOCATION_FAILED.
   ============================================================ */

const { AsyncLocalStorage } = require('node:async_hooks');

const als = new AsyncLocalStorage();
let installed = false;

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
  });

  process.on('uncaughtException', (err) => {
    console.error(`[runtime-guard:${tag}] uncaughtException:\n`, describeError(err), '\n', err?.stack || '');
    respondSafe(als.getStore()?.res);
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
