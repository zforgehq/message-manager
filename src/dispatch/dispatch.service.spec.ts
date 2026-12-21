import { testEnv } from '../test-env';
import type { Contact } from '../messages/contacts.repository';
import { DispatchService, dispatchSkipReason, personalize } from './dispatch.service';

const contact = (p: Partial<Contact> = {}): Contact => ({
  wa_id: '5534999998888', profile_name: 'Ana Perfil', label: null, opted_in: false, opted_out: false,
  last_inbound_at: null, last_outbound_at: null, created_at: new Date(), updated_at: new Date(), ...p,
});

describe('disparos', () => {
  beforeEach(() => testEnv({ DISPATCH_MAX_RECIPIENTS: '3' }));

  it('motivos para ficar de fora', () => {
    expect(dispatchSkipReason(undefined, 'template')).toMatch(/nunca falou/);
    expect(dispatchSkipReason(contact({ opted_out: true, opted_in: true }), 'template')).toMatch(/não receber/);
    expect(dispatchSkipReason(contact(), 'template')).toMatch(/sem opt-in/);
    expect(dispatchSkipReason(contact({ opted_in: true }), 'template')).toBeNull();
    expect(dispatchSkipReason(contact({ opted_in: true }), 'text')).toMatch(/janela/);
    expect(dispatchSkipReason(contact({ last_inbound_at: new Date() }), 'text')).toBeNull();
  });

  it('personaliza com apelido, perfil ou número', () => {
    expect(personalize('Oi {nome}!', contact({ label: 'Aninha' }))).toBe('Oi Aninha!');
    expect(personalize('Oi {nome}!', contact())).toBe('Oi Ana Perfil!');
    expect(personalize('Oi {nome}!', contact({ profile_name: null }))).toBe('Oi +5534999998888!');
  });

  function serviceWith(contacts: Contact[]) {
    const queries: { sql: string; params: unknown[] }[] = [];
    const tx = { query: jest.fn(async (sql: string, params: unknown[]) => { queries.push({ sql, params }); return { rows: [{ id: '7' }] }; }) };
    const db = { transaction: jest.fn(async (fn: (c: typeof tx) => unknown) => fn(tx)) };
    const repo = { getMany: jest.fn(async () => contacts) };
    return { svc: new DispatchService(db as never, repo as never), queries };
  }

  it('enfileira só quem pode receber e devolve os demais em skipped', async () => {
    const { svc, queries } = serviceWith([contact({ wa_id: '551', opted_in: true }), contact({ wa_id: '552', opted_out: true })]);
    const r = await svc.create({ payload: { template: { name: 't', language: 'pt_BR' } }, recipients: ['551', '552', '553', '551'] });
    expect(r).toEqual({
      id: '7', kind: 'template', queued: 1,
      skipped: [{ waId: '552', reason: 'pediu para não receber mensagens' }, { waId: '553', reason: expect.stringMatching(/nunca falou/) }],
    });
    expect(queries[1].params).toEqual(['7', ['551']]);
  });

  it('recusa acima do limite e quando ninguém pode receber', async () => {
    const { svc } = serviceWith([]);
    await expect(svc.create({ payload: { text: 'oi' }, recipients: ['1111111111', '2222222222', '3333333333', '4444444444'] })).rejects.toThrow(/no máximo 3/);
    await expect(svc.create({ payload: { text: 'oi' }, recipients: ['1111111111'] })).rejects.toThrow(/nenhum destinatário/);
  });
});
