import { Contact, canInitiate, windowOpen } from './contacts.repository';
import { sendBlocker } from './messages.service';
import { splitForWhatsApp } from './notifier.service';

const HOUR = 3600_000;
const contact = (p: Partial<Contact> = {}): Contact => ({
  wa_id: '55', profile_name: null, label: null, opted_in: false, opted_out: false,
  last_inbound_at: null, last_outbound_at: null, created_at: new Date(), updated_at: new Date(), ...p,
});
const tpl = { template: { name: 'aviso', language: 'pt_BR' } };

describe('regras de envio', () => {
  it('janela de 24h', () => {
    expect(windowOpen(contact({ last_inbound_at: new Date(Date.now() - 23 * HOUR) }))).toBe(true);
    expect(windowOpen(contact({ last_inbound_at: new Date(Date.now() - 25 * HOUR) }))).toBe(false);
    expect(windowOpen(contact())).toBe(false);
  });

  it('só inicia conversa com quem falou com o número ou deu opt-in, e nunca com quem saiu', () => {
    expect(canInitiate(contact())).toBe(false);
    expect(canInitiate(contact({ opted_in: true }))).toBe(true);
    expect(canInitiate(contact({ last_inbound_at: new Date(0) }))).toBe(true);
    expect(canInitiate(contact({ opted_in: true, opted_out: true }))).toBe(false);
  });

  it('texto livre exige janela aberta; template exige consentimento', () => {
    const open = contact({ last_inbound_at: new Date() });
    const old = contact({ last_inbound_at: new Date(Date.now() - 48 * HOUR) });
    expect(sendBlocker(open, { text: 'oi' })).toBeNull();
    expect(sendBlocker(old, { text: 'oi' })).toMatch(/janela de 24h/);
    expect(sendBlocker(old, tpl)).toBeNull();
    expect(sendBlocker(contact(), tpl)).toMatch(/opt-in/);
    expect(sendBlocker(contact({ opted_in: true, opted_out: true }), tpl)).toMatch(/não receber/);
  });

  it('skipConsent libera o consentimento mas não a janela', () => {
    expect(sendBlocker(contact(), tpl, true)).toBeNull();
    expect(sendBlocker(contact(), { text: 'oi' }, true)).toMatch(/janela/);
  });
});

describe('splitForWhatsApp', () => {
  it('não divide texto curto', () => expect(splitForWhatsApp('abc', 10)).toEqual(['abc']));
  it('divide em quebras de linha sem passar do limite', () => {
    const text = Array.from({ length: 30 }, (_, i) => `linha ${i}`).join('\n');
    const parts = splitForWhatsApp(text, 50);
    expect(parts.every((p) => p.length <= 50)).toBe(true);
    expect(parts.join('\n')).toBe(text);
  });
  it('corta palavra gigante no limite', () => {
    const parts = splitForWhatsApp('x'.repeat(25), 10);
    expect(parts).toEqual(['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(5)]);
  });
});
