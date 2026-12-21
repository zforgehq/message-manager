// Teste de ponta a ponta contra a API rodando local com WA_DRY_RUN=true (nada vai para a Meta).
// Precisa de um banco vazio e da API com estas variáveis (além das obrigatórias):
//   WA_PHONE_NUMBER_ID=111  WA_APP_SECRET=segredo-do-app  WA_VERIFY_TOKEN=verificacao-1234567
//   WA_DRY_RUN=true  OWNER_WA_ID=5534999990000  PORT=3917  MONITOR_WEBHOOK_SECRET=hook-secret
//   MONITOR_SILENCE_CHECK_SECONDS=15  DISPATCH_PER_MINUTE=600
//   sem OPENAI_API_KEY nem GEMINI_API_KEY: a IA fica desligada e o teste confere que só as análises
//   param (o resto da aplicação, inclusive relatórios com contagens e monitores de resumo, segue funcionando)
// e de um acesso criado com `pnpm access create smoke`, passado em MM_KEY_ID e MM_SECRET_KEY.
// Rodar: MM_KEY_ID=... MM_SECRET_KEY=... node scripts/smoke.mjs   (~2 min por causa do monitor de silêncio)
// Contra o docker compose: copie scripts/ para o contêiner da API e rode lá com MM_BASE=http://127.0.0.1:3000
// (o monitor de webhook chama 127.0.0.1:3918, que precisa ser o mesmo host da API).
import { createHmac } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { tesseraHeaders } = require('./tessera-sign.js');
const { createHmacFetch } = require('@zforgehq/tessera');

// MM_BASE muda o endereço (ex.: dentro do contêiner da API, http://127.0.0.1:3000).
const BASE = process.env.MM_BASE ?? 'http://127.0.0.1:3917';
const KEY_ID = process.env.MM_KEY_ID, SECRET = process.env.MM_SECRET_KEY;
if (!KEY_ID || !SECRET) throw new Error('defina MM_KEY_ID e MM_SECRET_KEY (pnpm access create smoke)');
const ANA = '5534988887777', BIA = '5534977776666', OWNER = '5534999990000', STRANGER = '5511900001111';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`); if (!cond) failures++; };

/** Requisição assinada com scripts/tessera-sign.js (o mesmo código sugerido para o n8n). */
function signedHeaders(method, path, body, secret = SECRET) {
  const url = new URL(BASE + path);
  const query = {};
  for (const [k, v] of url.searchParams) query[k] = k in query ? [].concat(query[k], v) : v;
  return tesseraHeaders({ keyId: KEY_ID, secretKey: secret, method, path: url.pathname, query, body });
}
async function raw(method, path, body, headers) {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...headers }, body });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json };
}
async function api(method, path, body, signed = true) {
  const payload = body ? JSON.stringify(body) : '';
  return raw(method, path, payload || undefined, signed ? signedHeaders(method, path, payload) : {});
}
let seq = 0;
async function inbound(from, text, name) {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'w', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: '111' },
    contacts: [{ wa_id: from, profile: { name } }],
    messages: [{ from, id: `wamid.in.${Date.now()}.${++seq}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }],
  } }] }] });
  return signed(body);
}
async function signed(body, secret = 'segredo-do-app') {
  const sig = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
  const res = await fetch(BASE + '/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body });
  return { status: res.status, body };
}

// servidor que faz o papel do n8n
const hooks = [];
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { hooks.push({ sig: req.headers['x-mm-signature'], body: b }); res.end('ok'); }); });
await new Promise((r) => srv.listen(3918, '127.0.0.1', r));

check('health público', (await api('GET', '/health', null, false)).status === 200);
check('sem assinatura → 401', (await api('GET', '/contacts', null, false)).status === 401);
check('segredo errado → 401', (await raw('GET', '/contacts', undefined, signedHeaders('GET', '/contacts', '', 'f'.repeat(64)))).status === 401);
const once = signedHeaders('GET', '/contacts', '');
check('assinatura válida → 200', (await raw('GET', '/contacts', undefined, once)).status === 200);
check('mesma assinatura repetida (replay) → 401', (await raw('GET', '/contacts', undefined, once)).status === 401);
const tampered = signedHeaders('POST', '/messages', JSON.stringify({ to: '5534988887777', text: 'a' }));
check('corpo alterado depois de assinar → 401', (await raw('POST', '/messages', JSON.stringify({ to: '5534988887777', text: 'b' }), tampered)).status === 401);
const libFetch = createHmacFetch({ baseUrl: BASE, keyId: KEY_ID, secretKey: SECRET });
check('cliente da lib Tessera (createHmacFetch) com query → 200', (await libFetch('/contacts', { query: { search: 'ana', limit: 5 } })).status === 200);
const v = await fetch(`${BASE}/webhook?hub.mode=subscribe&hub.verify_token=verificacao-1234567&hub.challenge=abc123`);
check('verificação do webhook devolve challenge', v.status === 200 && (await v.text()) === 'abc123');
check('verificação com token errado → 403', (await fetch(`${BASE}/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`)).status === 403);
check('webhook com assinatura errada → 401', (await signed('{"object":"whatsapp_business_account","entry":[]}', 'outro')).status === 401);

const kw = await api('POST', '/monitors', { name: 'Orçamentos', trigger: { type: 'keyword', value: 'orçamento' }, action: { type: 'notify' } });
check('cria monitor de palavra-chave', kw.status === 201, JSON.stringify(kw.json).slice(0, 120));
const hk = await api('POST', '/monitors', { name: 'Para o n8n', trigger: { type: 'any' }, action: { type: 'webhook', url: 'http://127.0.0.1:3918/hook' } });
check('cria monitor de webhook', hk.status === 201);
check('monitor de silêncio com reply é recusado', (await api('POST', '/monitors', { name: 'x', trigger: { type: 'silence', minutes: 5 }, action: { type: 'reply', text: 'oi' } })).status === 400);
check('regex inválida é recusada', (await api('POST', '/monitors', { name: 'x', trigger: { type: 'regex', value: '(' }, action: { type: 'notify' } })).status === 400);

const first = await inbound(ANA, 'Oi! Pode me mandar um orçamento?', 'Ana Souza');
check('webhook assinado → 200', first.status === 200);
await sleep(1500);
const msgs = await api('GET', `/contacts/${ANA}/messages`);
check('mensagem recebida gravada e decifrada', msgs.json[0]?.text === 'Oi! Pode me mandar um orçamento?', JSON.stringify(msgs.json));
const runsKw = await api('GET', `/monitors/${kw.json.id}/runs`);
check('monitor de palavra-chave rodou (dono fora da janela → erro esperado)', runsKw.json.length === 1 && runsKw.json[0].status === 'error' && /janela/.test(runsKw.json[0].detail), JSON.stringify(runsKw.json));
check('webhook do monitor chegou assinado', hooks.length === 1 && hooks[0].sig === 'sha256=' + createHmac('sha256', 'hook-secret').update(hooks[0].body).digest('hex'));
check('payload do webhook tem contato e texto', JSON.parse(hooks[0]?.body ?? '{}').contact?.name === 'Ana Souza' && JSON.parse(hooks[0].body).message.text.includes('orçamento'));

// webhook repetido pela Meta não processa de novo
await signed(first.body);
await sleep(800);
check('webhook repetido é ignorado', (await api('GET', `/monitors/${kw.json.id}/runs`)).json.length === 1 && hooks.length === 1);

// dono manda comando pelo WhatsApp
await inbound(OWNER, '/pendentes', 'Eu');
await sleep(1500);
const ownerMsgs = await api('GET', `/contacts/${OWNER}/messages`);
const reply = ownerMsgs.json.find((m) => m.direction === 'out');
check('comando /pendentes respondido ao dono, sem o próprio dono', reply?.text?.includes('Ana Souza') && !reply.text.includes('5534999990000'), reply?.text);
check('comando do dono não dispara monitores', hooks.length === 1);
await inbound(OWNER, '/relatorio', 'Eu');
await sleep(1500);
const relReply = (await api('GET', `/contacts/${OWNER}/messages`)).json.find((m) => m.direction === 'out' && /Relatório/.test(m.text ?? ''));
check('/relatorio sem IA responde com as contagens', /1 conversas/.test(relReply?.text ?? '') && /Sem análise da IA/.test(relReply.text), relReply?.text);

// envio avulso
const sendOk = await api('POST', '/messages', { to: ANA, text: 'Claro, já te mando.' });
check('envio de texto com janela aberta', sendOk.status === 201 && sendOk.json.status === 'sent', JSON.stringify(sendOk.json));
const sendNo = await api('POST', '/messages', { to: STRANGER, text: 'oi' });
check('texto para quem nunca falou é bloqueado', sendNo.status === 403, JSON.stringify(sendNo.json));
check('envio com corpo inválido → 400', (await api('POST', '/messages', { to: ANA })).status === 400);

// disparo
const d = await api('POST', '/dispatches', { name: 'teste', template: { name: 'promo_dezembro', bodyParams: ['{nome}'] }, recipients: [ANA, STRANGER] });
check('disparo enfileira 1 e pula quem não pode', d.status === 201 && d.json.queued === 1 && d.json.skipped[0]?.waId === STRANGER, JSON.stringify(d.json));
// A fila confere itens novos a cada 3 s quando está parada.
let dd;
for (let i = 0; i < 20; i++) { await sleep(500); dd = await api('GET', `/dispatches/${d.json.id}`); if (dd.json.status === 'done') break; }
check('disparo enviado e concluído', dd.json.status === 'done' && dd.json.items[0].status === 'sent', JSON.stringify(dd.json));
const wamid = dd.json.items[0].wamid;
await signed(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '111' }, statuses: [{ id: wamid, status: 'delivered', timestamp: '1', recipient_id: ANA }] } }] }] }));
await sleep(500);
dd = await api('GET', `/dispatches/${d.json.id}`);
check('status de entrega atualiza o item', dd.json.items[0].status === 'delivered');
const anaMsgs = await api('GET', `/contacts/${ANA}/messages`);
check('template gravado com {nome} trocado', anaMsgs.json.some((m) => m.text === '[template promo_dezembro] (Ana Souza)'), JSON.stringify(anaMsgs.json.map((m) => m.text)));

// relatórios
const rep = await api('POST', '/reports', { ai: false });
check('relatório sem IA', rep.status === 201 && rep.json.totals.conversations === 1 && rep.json.totals.awaitingReply === 0, JSON.stringify(rep.json.totals));
const repAi = await api('POST', '/reports', {});
check('relatório com IA pedida e sem chave sai com as contagens', repAi.status === 201 && repAi.json.totals.conversations === 1 && repAi.json.ai === null
  && /não está configurada/.test(repAi.json.aiError ?? '') && !/OPENAI|GEMINI|\.env/.test(repAi.json.aiError), JSON.stringify({ ai: repAi.json.ai, aiError: repAi.json.aiError }));
const sum = await api('POST', `/reports/conversations/${ANA}/summary`, {});
check('resumo sem IA → 503 com mensagem genérica', sum.status === 503 && !/OPENAI|GEMINI|\.env/.test(JSON.stringify(sum.json)), JSON.stringify(sum.json));
const prov = await api('GET', '/ai/providers');
check('lista os provedores de IA, nenhum configurado', prov.status === 200 && prov.json.default === 'openai' && prov.json.providers.length === 2
  && prov.json.providers.every((p) => p.configured === false), JSON.stringify(prov.json));
const noKey = await api('POST', `/reports/conversations/${ANA}/summary`, { provider: 'gemini' });
check('provedor escolhido no pedido sem chave → 503 genérico', noKey.status === 503 && !/GEMINI|\.env/.test(JSON.stringify(noKey.json)), JSON.stringify(noKey.json));
const badProv = await api('POST', '/reports', { provider: 'claude' });
check('provedor desconhecido → 400', badProv.status === 400);

// silêncio + saída + exclusão
const sil = await api('POST', '/monitors', { name: 'Sem resposta', trigger: { type: 'silence', minutes: 1 }, action: { type: 'notify' } });
const silSum = await api('POST', '/monitors', { name: 'Resumo do silêncio', trigger: { type: 'silence', minutes: 1 }, action: { type: 'summary', hours: 1 } });
check('monitor de resumo é criado mesmo sem IA', silSum.status === 201);
await inbound(BIA, 'Alguém aí?', 'Bia');
await inbound(ANA, 'PARAR', 'Ana Souza');
await sleep(1500);
check('PARAR marca opt-out', (await api('GET', `/contacts/${ANA}`)).json.optedOut === true);
const d2 = await api('POST', '/dispatches', { template: { name: 'promo_dezembro' }, recipients: [ANA] });
check('quem saiu fica fora do disparo', d2.status === 400);
await inbound(ANA, 'Excluir meus dados', 'Ana Souza');
await sleep(1500);
check('"Excluir meus dados" apaga o contato', (await api('GET', `/contacts/${ANA}`)).status === 404);

console.log('esperando o monitor de silêncio (~90s)...');
let silRuns = [];
for (let i = 0; i < 12 && !silRuns.length; i++) { await sleep(10_000); silRuns = (await api('GET', `/monitors/${sil.json.id}/runs`)).json; }
check('monitor de silêncio avisou o dono', silRuns.length === 1 && silRuns[0].status === 'ok' && silRuns[0].waId === BIA, JSON.stringify(silRuns));
const ownerAfter = await api('GET', `/contacts/${OWNER}/messages`);
check('aviso de silêncio chegou no número do dono', ownerAfter.json.some((m) => m.direction === 'out' && /Sem resposta.*Bia/s.test(m.text ?? '')));
const sumRuns = (await api('GET', `/monitors/${silSum.json.id}/runs`)).json;
check('monitor de resumo sem IA ainda avisa o dono', sumRuns.length === 1 && sumRuns[0].status === 'ok' && /sem resumo/.test(sumRuns[0].detail), JSON.stringify(sumRuns));
check('aviso sem resumo traz a mensagem do contato', ownerAfter.json.some((m) => m.direction === 'out' && /Resumo do silêncio.*Alguém aí\?.*Sem resumo/s.test(m.text ?? '')));

srv.close();
console.log(failures ? `\n${failures} falha(s)` : '\ntudo certo');
process.exit(failures ? 1 : 0);
