import type { StoredMessage } from '../messages/messages.repository';
import { conversationStats, groupByContact, renderTranscript } from './transcript';

const t0 = new Date('2026-12-20T12:00:00Z').getTime();
let seq = 0;
const m = (direction: 'in' | 'out', minutes: number, text: string | null, p: Partial<StoredMessage> = {}): StoredMessage => ({
  id: String(++seq), wamid: `w${seq}`, contact_wa_id: '55', direction, type: 'text', text, media_id: null, media_mime: null,
  status: direction === 'in' ? 'received' : 'sent', error: null, origin: null, sent_at: new Date(t0 + minutes * 60_000), ...p,
});
const fmt = (d: Date) => d.toISOString().slice(11, 16);

describe('transcrição e estatísticas', () => {
  it('escreve quem falou, mídia e falhas', () => {
    const text = renderTranscript('Ana', [
      m('in', 0, 'Oi\nTudo bem?'),
      m('out', 1, 'Tudo!'),
      m('in', 2, 'veja', { type: 'image' }),
      m('in', 3, null, { type: 'audio' }),
      m('out', 4, 'ok', { status: 'failed' }),
    ], fmt);
    expect(text).toBe([
      '[12:00] Ana: Oi ⏎ Tudo bem?',
      '[12:01] EU: Tudo!',
      '[12:02] Ana: [imagem] veja',
      '[12:03] Ana: [áudio]',
      '[12:04] EU: ok (não entregue)',
    ].join('\n'));
  });

  it('calcula tempo médio de primeira resposta e se está esperando resposta', () => {
    const s = conversationStats('55', [
      m('in', 0, 'a'), m('in', 5, 'b'), m('out', 10, 'r1'),
      m('in', 20, 'c'), m('out', 25, 'falhou', { status: 'failed' }), m('out', 40, 'r2'),
      m('in', 60, 'd'),
    ]);
    expect(s).toMatchObject({ inbound: 4, outbound: 3, failed: 1, avgFirstResponseMinutes: 15, awaitingReply: true });
  });

  it('agrupa por contato mantendo a ordem', () => {
    const list = [m('in', 0, 'a', { contact_wa_id: '1' }), m('in', 1, 'b', { contact_wa_id: '2' }), m('out', 2, 'c', { contact_wa_id: '1' })];
    const g = groupByContact(list);
    expect([...g.keys()]).toEqual(['1', '2']);
    expect(g.get('1')!.map((x) => x.text)).toEqual(['a', 'c']);
  });
});
