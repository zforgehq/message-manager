import { createHmac, timingSafeEqual } from 'node:crypto';

/** Confere o X-Hub-Signature-256 que a Meta manda em cada webhook (HMAC-SHA256 do corpo cru com o App Secret). */
export function verifyMetaSignature(rawBody: Buffer | undefined, header: string | undefined, appSecret: string): boolean {
  if (!rawBody || !header?.startsWith('sha256=')) return false;
  const received = Buffer.from(header.slice('sha256='.length), 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return received.length === expected.length && timingSafeEqual(received, expected);
}
