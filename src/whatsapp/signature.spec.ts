import { createHmac } from 'node:crypto';
import { verifyMetaSignature } from './signature';

describe('verifyMetaSignature', () => {
  const secret = 'app-secret';
  const body = Buffer.from('{"object":"whatsapp_business_account"}');
  const good = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

  it('aceita a assinatura correta', () => expect(verifyMetaSignature(body, good, secret)).toBe(true));
  it('recusa corpo alterado', () => expect(verifyMetaSignature(Buffer.from('{}'), good, secret)).toBe(false));
  it('recusa outro segredo', () => expect(verifyMetaSignature(body, good, 'outro')).toBe(false));
  it('recusa cabeçalho ausente ou malformado', () => {
    expect(verifyMetaSignature(body, undefined, secret)).toBe(false);
    expect(verifyMetaSignature(body, 'sha1=abc', secret)).toBe(false);
    expect(verifyMetaSignature(body, 'sha256=zz', secret)).toBe(false);
    expect(verifyMetaSignature(undefined, good, secret)).toBe(false);
  });
});
