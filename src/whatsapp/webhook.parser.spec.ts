import { parseWebhook } from './webhook.parser';

const wrap = (value: object, phoneNumberId = '111') => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, ...value } }] }],
});

describe('parseWebhook', () => {
  it('lê texto, nome de perfil e horário', () => {
    const r = parseWebhook(wrap({
      contacts: [{ wa_id: '5534999998888', profile: { name: 'Ana' } }],
      messages: [{ from: '5534999998888', id: 'wamid.1', timestamp: '1766300000', type: 'text', text: { body: 'Oi!' } }],
    }), '111');
    expect(r.messages).toEqual([{
      wamid: 'wamid.1', from: '5534999998888', profileName: 'Ana', timestamp: new Date(1766300000 * 1000),
      type: 'text', text: 'Oi!', mediaId: null, mediaMime: null,
    }]);
  });

  it('lê mídia com legenda, botão, lista e localização', () => {
    const r = parseWebhook(wrap({
      messages: [
        { from: '1', id: 'a', timestamp: '1', type: 'image', image: { id: 'm1', mime_type: 'image/jpeg', caption: 'foto' } },
        { from: '1', id: 'b', timestamp: '1', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'x', title: 'Opção 2' } } },
        { from: '1', id: 'c', timestamp: '1', type: 'button', button: { text: 'Sim', payload: 'Y' } },
        { from: '1', id: 'd', timestamp: '1', type: 'location', location: { latitude: -18.9, longitude: -48.2, name: 'Casa' } },
        { from: '1', id: 'e', timestamp: '1', type: 'audio', audio: { id: 'm2', mime_type: 'audio/ogg' } },
      ],
    }), '111');
    expect(r.messages.map((m) => [m.type, m.text, m.mediaId])).toEqual([
      ['image', 'foto', 'm1'],
      ['interactive', 'Opção 2', null],
      ['button', 'Sim', null],
      ['location', '[localização: Casa (-18.9, -48.2)]', null],
      ['audio', null, 'm2'],
    ]);
  });

  it('lê status com erro', () => {
    const r = parseWebhook(wrap({
      statuses: [
        { id: 'wamid.9', status: 'failed', timestamp: '2', recipient_id: '55', errors: [{ code: 131047, title: 'Re-engagement message' }] },
        { id: 'wamid.8', status: 'read', timestamp: '2', recipient_id: '55' },
        { id: 'wamid.7', status: 'deleted', timestamp: '2', recipient_id: '55' },
      ],
    }), '111');
    expect(r.statuses.map((s) => [s.wamid, s.status, s.error])).toEqual([
      ['wamid.9', 'failed', '131047 Re-engagement message'],
      ['wamid.8', 'read', null],
    ]);
  });

  it('ignora outro número, outro objeto e campos que não são messages', () => {
    expect(parseWebhook(wrap({ messages: [{ from: '1', id: 'a', type: 'text', text: { body: 'x' } }] }, '999'), '111').messages).toHaveLength(0);
    expect(parseWebhook({ object: 'page', entry: [] }, '111').messages).toHaveLength(0);
    expect(parseWebhook(null, '111').messages).toHaveLength(0);
    expect(parseWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'account_update', value: {} }] }] }, '111').messages).toHaveLength(0);
  });
});
