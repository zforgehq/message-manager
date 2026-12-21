import { Cipher } from './crypto';

describe('Cipher', () => {
  const cipher = new Cipher(Buffer.alloc(32, 1).toString('base64'));

  it('cifra e decifra, com IV diferente a cada vez', () => {
    const a = cipher.encrypt('olá, tudo bem? 🙂')!;
    const b = cipher.encrypt('olá, tudo bem? 🙂')!;
    expect(a).not.toBe(b);
    expect(a).not.toContain('olá');
    expect(cipher.decrypt(a)).toBe('olá, tudo bem? 🙂');
  });

  it('mantém null', () => {
    expect(cipher.encrypt(null)).toBeNull();
    expect(cipher.decrypt(null)).toBeNull();
  });

  it('recusa conteúdo adulterado ou chave errada', () => {
    const sealed = cipher.encrypt('segredo')!;
    const parts = sealed.split('.');
    parts[3] = Buffer.from('outra coisa').toString('base64url');
    expect(() => cipher.decrypt(parts.join('.'))).toThrow();
    const other = new Cipher(Buffer.alloc(32, 2).toString('base64'));
    expect(() => other.decrypt(sealed)).toThrow();
  });

  it('exige chave de 32 bytes', () => {
    expect(() => new Cipher(Buffer.alloc(16).toString('base64'))).toThrow();
  });
});
