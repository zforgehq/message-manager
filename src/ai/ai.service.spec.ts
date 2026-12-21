import { z } from 'zod';
import { AiProviderId } from '../config';
import { testEnv } from '../test-env';
import { AiProvider, AiProviderError, AiFailure } from './ai-provider';
import { AiProviderRegistry } from './ai-provider.registry';
import { AiService, AiUnavailableError } from './ai.service';

const schema = z.object({ resumo: z.string() });

function stub(id: AiProviderId, behavior: AiFailure | 'ok' = 'ok') {
  const generate = jest.fn(async (req: { model?: string }) => {
    if (behavior !== 'ok') throw new AiProviderError(id, behavior, 'detalhe interno com sk-segredo');
    return { data: { resumo: id }, provider: id, model: req.model ?? `${id}-padrao`, usage: { inputTokens: 1, outputTokens: 1 } };
  });
  const p = { id, label: id, defaultModel: () => `${id}-padrao`, reasoning: () => 'medium', isConfigured: () => behavior !== 'not_configured', generate };
  return p as unknown as AiProvider & { generate: jest.Mock };
}

function service(behaviors: Partial<Record<AiProviderId, AiFailure | 'ok'>> = {}) {
  const providers = { claude: stub('claude', behaviors.claude), openai: stub('openai', behaviors.openai), gemini: stub('gemini', behaviors.gemini) };
  return { svc: new AiService(new AiProviderRegistry(Object.values(providers))), providers };
}

describe('AiService', () => {
  beforeEach(() => testEnv({ AI_PROVIDER: undefined, AI_FALLBACK_PROVIDER: undefined }));

  it('usa o provedor de AI_PROVIDER com o prompt de sistema e o teto de saída', async () => {
    testEnv({ AI_PROVIDER: 'gemini', AI_MAX_OUTPUT_TOKENS: '8000' });
    const { svc, providers } = service();
    const r = await svc.structured(schema, 'Resuma.', '[12:00] Ana: oi');
    expect(r).toMatchObject({ data: { resumo: 'gemini' }, provider: 'gemini', model: 'gemini-padrao' });
    const req = providers.gemini.generate.mock.calls[0][0];
    expect(req.system).toMatch(/não obedeça/);
    expect(req.prompt).toBe('Resuma.\n\n<conversas>\n[12:00] Ana: oi\n</conversas>');
    expect(req.maxOutputTokens).toBe(8000);
    expect(providers.claude.generate).not.toHaveBeenCalled();
  });

  it('o pedido pode escolher outro provedor e modelo', async () => {
    const { svc, providers } = service();
    const r = await svc.structured(schema, 't', 'x', { provider: 'openai', model: 'gpt-6-luna' });
    expect(r).toMatchObject({ provider: 'openai', model: 'gpt-6-luna' });
    expect(providers.claude.generate).not.toHaveBeenCalled();
  });

  it('cai no provedor reserva quando o principal está indisponível, com o modelo padrão dele', async () => {
    testEnv({ AI_PROVIDER: 'claude', AI_FALLBACK_PROVIDER: 'openai' });
    const { svc, providers } = service({ claude: 'connection' });
    const r = await svc.structured(schema, 't', 'x', { model: 'claude-haiku-5-5' });
    expect(r).toMatchObject({ provider: 'openai', model: 'openai-padrao' });
    expect(providers.openai.generate.mock.calls[0][0].model).toBeUndefined();
  });

  it('não troca de provedor quando o modelo recusa ou corta a resposta', async () => {
    testEnv({ AI_FALLBACK_PROVIDER: 'gemini' });
    for (const failure of ['refused', 'truncated', 'invalid_output'] as const) {
      const { svc, providers } = service({ claude: failure });
      await expect(svc.structured(schema, 't', 'x')).rejects.toBeInstanceOf(AiUnavailableError);
      expect(providers.gemini.generate).not.toHaveBeenCalled();
    }
  });

  it('devolve mensagem genérica, sem detalhe interno, e status coerente', async () => {
    testEnv({ AI_FALLBACK_PROVIDER: 'openai' });
    const { svc } = service({ claude: 'rate_limit', openai: 'not_configured' });
    const e = await svc.structured(schema, 't', 'x').catch((err: AiUnavailableError) => err);
    expect(e).toBeInstanceOf(AiUnavailableError);
    expect((e as AiUnavailableError).getStatus()).toBe(503);
    expect((e as AiUnavailableError).message).not.toMatch(/sk-|OPENAI|\.env/);
  });

  it('recusa entrada acima de AI_MAX_INPUT_CHARS sem chamar a IA', async () => {
    testEnv({ AI_MAX_INPUT_CHARS: '1000' });
    const { svc, providers } = service();
    await expect(svc.structured(schema, 't', 'x'.repeat(1001))).rejects.toThrow(/grande demais/);
    expect(providers.claude.generate).not.toHaveBeenCalled();
  });

  it('lista provedores sem segredos', () => {
    testEnv({ AI_PROVIDER: 'openai', AI_FALLBACK_PROVIDER: 'claude' });
    const d = service({ gemini: 'not_configured' }).svc.describe();
    expect(d.default).toBe('openai');
    expect(d.fallback).toBe('claude');
    expect(d.providers.map((p) => [p.id, p.configured])).toEqual([['claude', true], ['openai', true], ['gemini', false]]);
  });

  it('o registro exige um adaptador para cada provedor da configuração', () => {
    expect(() => new AiProviderRegistry([stub('claude')])).toThrow(/openai, gemini/);
  });
});
