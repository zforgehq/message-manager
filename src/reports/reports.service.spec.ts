import { testEnv } from '../test-env';
import { AiUnavailableError } from '../ai/ai.service';
import { ReportsService, reportToText } from './reports.service';

const msg = (id: string, direction: 'in' | 'out', text: string, at: string) => ({
  id, wamid: null, contact_wa_id: '5534988887777', direction, type: 'text', text, media_id: null, media_mime: null,
  status: direction === 'in' ? 'received' : 'delivered', error: null, origin: null, sent_at: new Date(at),
});

function reports(structured: jest.Mock) {
  const contacts = { getMany: async () => [{ wa_id: '5534988887777', profile_name: 'Ana', label: null }] };
  const messages = {
    inPeriod: async () => [msg('1', 'in', 'Oi, tem orçamento?', '2026-12-20T10:00:00Z'), msg('2', 'out', 'Tem sim', '2026-12-20T10:05:00Z'), msg('3', 'in', 'Quanto fica?', '2026-12-20T10:06:00Z')],
  };
  return new ReportsService(contacts as never, messages as never, { structured } as never);
}

describe('ReportsService.periodReport sem IA', () => {
  beforeEach(() => testEnv());

  it('devolve as contagens e o motivo quando a IA não está disponível', async () => {
    const structured = jest.fn().mockRejectedValue(new AiUnavailableError('resumos indisponíveis: a IA escolhida não está configurada'));
    const r = await reports(structured).periodReport({ ai: true });
    expect(structured).toHaveBeenCalledTimes(1);
    expect(r.totals).toEqual({ conversations: 1, inbound: 2, outbound: 1, failed: 0, awaitingReply: 1 });
    expect(r.ai).toBeNull();
    expect(r.generatedBy).toBeNull();
    expect(r.aiError).toBe('resumos indisponíveis: a IA escolhida não está configurada');
    const text = reportToText(r);
    expect(text).toContain('1 conversas · 2 recebidas · 1 enviadas · 1 aguardando resposta');
    expect(text).toContain('• Ana');
    expect(text).toContain('Sem análise da IA: resumos indisponíveis');
  });

  it('com ai: false nem chama a IA', async () => {
    const structured = jest.fn();
    const r = await reports(structured).periodReport({ ai: false });
    expect(structured).not.toHaveBeenCalled();
    expect(r.aiError).toBeNull();
    expect(reportToText(r)).not.toContain('Sem análise');
  });

  it('erro que não é da IA continua sendo erro', async () => {
    const structured = jest.fn().mockRejectedValue(new Error('banco caiu'));
    await expect(reports(structured).periodReport({ ai: true })).rejects.toThrow('banco caiu');
  });
});
