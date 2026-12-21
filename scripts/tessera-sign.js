// Assinatura Tessera sem dependências, para clientes que não podem instalar @zforgehq/tessera
// (Code node do n8n, scripts). Mesmo protocolo da lib:
//   HMAC-SHA256(segredo, timestamp + MÉTODO + path + queryCanônica + sha256(corpo) + nonce)
// No n8n, habilite o módulo: NODE_FUNCTION_ALLOW_BUILTIN=crypto
const crypto = require('crypto');

function canonicalQuery(query) {
  if (!query) return '';
  return Object.keys(query)
    .sort()
    .flatMap((key) => (Array.isArray(query[key]) ? query[key] : [query[key]]).map((v) => `${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`))
    .join('&');
}

/**
 * Devolve os quatro headers. `path` é só o caminho (ex.: /reports), `query` um objeto
 * ({ limit: 10 }) e `body` a string exata que vai no corpo (ou '' sem corpo).
 */
function tesseraHeaders({ keyId, secretKey, method, path, query, body = '' }) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomBytes(16).toString('hex');
  const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
  const message = timestamp + method.toUpperCase() + path + canonicalQuery(query) + bodyHash + nonce;
  const signature = crypto.createHmac('sha256', secretKey.trim()).update(message).digest('hex');
  return { 'x-api-key': keyId, 'x-api-signature': signature, 'x-api-timestamp': timestamp, 'x-api-nonce': nonce };
}

module.exports = { tesseraHeaders, canonicalQuery };
