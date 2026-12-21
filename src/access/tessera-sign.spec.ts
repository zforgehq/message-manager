import { verifyCanonicalRequest } from '@zforgehq/tessera';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { tesseraHeaders } = require('../../scripts/tessera-sign.js');

describe('scripts/tessera-sign.js (usado no n8n)', () => {
  it('gera assinatura que a Tessera aceita, com query e corpo', () => {
    const body = JSON.stringify({ ai: false, nome: 'São João' });
    const query = { z: 'último', a: ['1', '2'] };
    const h = tesseraHeaders({ keyId: 'mm_1', secretKey: ' segredo ', method: 'post', path: '/reports', query, body });
    expect(h['x-api-key']).toBe('mm_1');
    expect(verifyCanonicalRequest(h['x-api-signature'], 'segredo', {
      timestamp: h['x-api-timestamp'], nonce: h['x-api-nonce'], method: 'POST', path: '/reports', query, body: Buffer.from(body),
    })).toBe(true);
    expect(verifyCanonicalRequest(h['x-api-signature'], 'segredo', {
      timestamp: h['x-api-timestamp'], nonce: h['x-api-nonce'], method: 'POST', path: '/reports', query, body: Buffer.from(`${body} `),
    })).toBe(false);
  });
});
