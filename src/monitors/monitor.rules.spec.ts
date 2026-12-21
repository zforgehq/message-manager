import { actionOf, inCooldown, matchesMessage, Monitor, normalize } from './monitor.rules';

const base: Monitor = {
  id: '1', name: 'm', enabled: true, contact_wa_id: null, trigger_type: 'any', trigger_value: null, silence_minutes: null,
  action_type: 'notify', action_config: {}, cooldown_minutes: 0, last_fired_at: null, created_at: new Date(),
};
const msg = (text: string | null, contactWaId = '55') => ({ contactWaId, text });

describe('regras dos monitores', () => {
  it('normaliza acentos e maiúsculas', () => expect(normalize('  Orçamento  URGENTE ')).toBe('orcamento urgente'));

  it('palavra-chave casa palavra inteira, sem acento e com expressão', () => {
    const m = { ...base, trigger_type: 'keyword' as const, trigger_value: 'orçamento, nota fiscal' };
    expect(matchesMessage(m, msg('Pode mandar o ORCAMENTO?'))).toBe(true);
    expect(matchesMessage(m, msg('cadê a nota fiscal!'))).toBe(true);
    expect(matchesMessage(m, msg('orçamentos'))).toBe(false);
    expect(matchesMessage(m, msg(null))).toBe(false);
  });

  it('regex ignora maiúsculas', () => {
    const m = { ...base, trigger_type: 'regex' as const, trigger_value: 'pedido\\s*#?\\d+' };
    expect(matchesMessage(m, msg('Meu PEDIDO #123 atrasou'))).toBe(true);
    expect(matchesMessage(m, msg('meu pedido atrasou'))).toBe(false);
  });

  it('respeita contato, ligado/desligado e não avalia silêncio por mensagem', () => {
    expect(matchesMessage({ ...base, contact_wa_id: '99' }, msg('oi', '55'))).toBe(false);
    expect(matchesMessage({ ...base, contact_wa_id: '55' }, msg('oi', '55'))).toBe(true);
    expect(matchesMessage({ ...base, enabled: false }, msg('oi'))).toBe(false);
    expect(matchesMessage({ ...base, trigger_type: 'silence', silence_minutes: 5 }, msg('oi'))).toBe(false);
  });

  it('intervalo de espera', () => {
    const now = Date.now();
    expect(inCooldown({ cooldown_minutes: 10, last_fired_at: new Date(now - 5 * 60_000) }, now)).toBe(true);
    expect(inCooldown({ cooldown_minutes: 10, last_fired_at: new Date(now - 11 * 60_000) }, now)).toBe(false);
    expect(inCooldown({ cooldown_minutes: 0, last_fired_at: new Date(now) }, now)).toBe(false);
  });

  it('monta a ação a partir da config gravada, com padrões', () => {
    expect(actionOf({ ...base, action_type: 'summary', action_config: {} })).toEqual({ type: 'summary', hours: 24 });
    expect(actionOf({ ...base, action_type: 'webhook', action_config: { url: 'http://n8n:5678/webhook/x' } }))
      .toEqual({ type: 'webhook', url: 'http://n8n:5678/webhook/x', includeText: true });
  });
});
