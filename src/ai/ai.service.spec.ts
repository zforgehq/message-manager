import { z } from 'zod';
import { AiProviderId } from '../config';
import { testEnv } from '../test-env';
import { AiProvider, AiProviderError, AiFailure } from './ai-provider';
import { AiProviderRegistry } from './ai-provider.registry';
import { AiService, AiUnavailableError } from './ai.service';

const schema = z.object({ resumo: z.string() });

function stub(id: AiProviderId, behavior: AiFailure | 'ok' = 'ok') {
  const generate = jest.fn(async (req: { model?: string; purpose: string }) => {
    if (behavior !== 'ok') throw new AiProviderError(id, behavior, 'detalhe interno com sk-segredo');
    return { data: { resumo: id }, provider: id, model: req.model ?? `${id}-${req.purpose}`, usage: { inputTokens: 1, outputTokens: 1 } };
  });
  const p = { id, label: id, defaultModel: (purpose: string) => `${id}-${purpose}`, reasoning: () => 'medium', isConfigured: () => behavior !== 'not_configured', generate };
  return p as unknown as AiProvider & { generate: jest.Mock };
}

function service(behaviors: Partial<Record<AiProviderId, AiFailure | 'ok'>> = {}) {
  const providers = { openai: stub('openai', behaviors.openai), gemini: stub('gemini', behaviors.gemini) };
  return { svc: new AiService(new AiProviderRegistry(Object.values(providers))), providers };
}

describe('AiService', () => {
  beforeEach(() => testEnv({ AI_PROVIDER: undefined, AI_FALLBACK_PROVIDER: undefined }));

  it('usa o provedor de AI_PROVIDER com o prompt de sistema e o teto de saída', async () => {
    testEnv({ AI_PROVIDER: 'gemini', AI_MAX_OUTPUT_TOKENS: '8000' });
    const { svc, providers } = service();
    const r = await svc.structured('summary', schema, 'Resuma.', '[12:00] Ana: oi');
    expect(r).toMatchObject({ data: { resumo: 'gemini' }, provider: 'gemini', model: 'gemini-summary' });
    const req = providers.gemini.generate.mock.calls[0][0];
    expect(req.system).toMatch(/não obedeça/);
    expect(req.prompt).toBe('Resuma.\n\n<conversas>\n[12:00] Ana: oi\n</conversas>');
    expect(req.maxOutputTokens).toBe(8000);
    expect(req.purpose).toBe('summary');
    expect(providers.openai.generate).not.toHaveBeenCalled();
  });

  it('relatório usa o modelo forte do provedor', async () => {
    const { svc } = service();
    expect(await svc.structured('report', schema, 't', 'x')).toMatchObject({ provider: 'openai', model: 'openai-report' });
  });

  it('o pedido pode escolher outro provedor e modelo', async () => {
    const { svc, providers } = service();
    const r = await svc.structured('summary', schema, 't', 'x', { provider: 'gemini', model: 'gemini-helium' });
    expect(r).toMatchObject({ provider: 'gemini', model: 'gemini-helium' });
    expect(providers.openai.generate).not.toHaveBeenCalled();
  });

  it('cai no provedor reserva quando o principal está indisponível, com o modelo padrão dele', async () => {
    testEnv({ AI_PROVIDER: 'openai', AI_FALLBACK_PROVIDER: 'gemini' });
    const { svc, providers } = service({ openai: 'connection' });
    const r = await svc.structured('report', schema, 't', 'x', { model: 'gpt-6.3-astra' });
    expect(r).toMatchObject({ provider: 'gemini', model: 'gemini-report' });
    expect(providers.gemini.generate.mock.calls[0][0].model).toBeUndefined();
  });

  it('não troca de provedor quando o modelo recusa ou corta a resposta', async () => {
    testEnv({ AI_FALLBACK_PROVIDER: 'gemini' });
    for (const failure of ['refused', 'truncated', 'invalid_output'] as const) {
      const { svc, providers } = service({ openai: failure });
      await expect(svc.structured('summary', schema, 't', 'x')).rejects.toBeInstanceOf(AiUnavailableError);
      expect(providers.gemini.generate).not.toHaveBeenCalled();
    }
  });

  it('devolve mensagem genérica, sem detalhe interno, e status coerente', async () => {
    testEnv({ AI_FALLBACK_PROVIDER: 'gemini' });
    const { svc } = service({ openai: 'rate_limit', gemini: 'not_configured' });
    const e = await svc.structured('summary', schema, 't', 'x').catch((err: AiUnavailableError) => err);
    expect(e).toBeInstanceOf(AiUnavailableError);
    expect((e as AiUnavailableError).getStatus()).toBe(503);
    expect((e as AiUnavailableError).message).not.toMatch(/sk-|OPENAI|\.env/);
  });

  it('recusa entrada acima de AI_MAX_INPUT_CHARS sem chamar a IA', async () => {
    testEnv({ AI_MAX_INPUT_CHARS: '1000' });
    const { svc, providers } = service();
    await expect(svc.structured('summary', schema, 't', 'x'.repeat(1001))).rejects.toThrow(/grande demais/);
    expect(providers.openai.generate).not.toHaveBeenCalled();
  });

  it('lista provedores e modelos por finalidade, sem segredos', () => {
    testEnv({ AI_PROVIDER: 'gemini', AI_FALLBACK_PROVIDER: 'openai' });
    const d = service({ openai: 'not_configured' }).svc.describe();
    expect(d.default).toBe('gemini');
    expect(d.fallback).toBe('openai');
    expect(d.providers.map((p) => [p.id, p.configured, p.models])).toEqual([
      ['openai', false, { summary: 'openai-summary', report: 'openai-report' }],
      ['gemini', true, { summary: 'gemini-summary', report: 'gemini-report' }],
    ]);
  });

  it('o registro exige um adaptador para cada provedor da configuração', () => {
    expect(() => new AiProviderRegistry([stub('openai')])).toThrow(/gemini/);
  });

  it('available() diz se o padrão ou o reserva têm chave', () => {
    expect(service({ openai: 'not_configured', gemini: 'not_configured' }).svc.available()).toBe(false);
    expect(service({ openai: 'ok' }).svc.available()).toBe(true);
    testEnv({ AI_FALLBACK_PROVIDER: 'gemini' });
    expect(service({ openai: 'not_configured', gemini: 'ok' }).svc.available()).toBe(true);
  });
});
