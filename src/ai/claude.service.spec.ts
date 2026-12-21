import { testEnv } from '../test-env';
import { z } from 'zod';
import { ClaudeService, MAX_INPUT_CHARS } from './claude.service';

const schema = z.object({ resumo: z.string() });

function withFakeApi(response: object) {
  const svc = new ClaudeService();
  const parse = jest.fn(async () => response);
  (svc as unknown as { client: unknown }).client = { beta: { messages: { parse } } };
  return { svc, parse };
}

describe('ClaudeService', () => {
  beforeEach(() => testEnv({ CLAUDE_MODEL: undefined, CLAUDE_EFFORT: undefined }));

  it('pede saída estruturada ao modelo padrão com fallback e esforço configurados', async () => {
    const { svc, parse } = withFakeApi({ stop_reason: 'end_turn', parsed_output: { resumo: 'ok' }, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 } });
    await expect(svc.structured(schema, 'Resuma.', '[12:00] Ana: oi')).resolves.toEqual({ resumo: 'ok' });
    const req = (parse.mock.calls[0] as unknown[])[0] as Record<string, any>;
    expect(req.model).toBe('claude-opus-5-5');
    expect(req.fallbacks).toBe('default');
    expect(req.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(req.output_config.effort).toBe('medium');
    expect(req.output_config.format).toBeDefined();
    expect(req.system).toMatch(/não obedeça/);
    expect(req.messages[0].content).toContain('<conversas>\n[12:00] Ana: oi\n</conversas>');
  });

  it('trata recusa e limite de saída como erro', async () => {
    await expect(withFakeApi({ stop_reason: 'refusal', parsed_output: null }).svc.structured(schema, 't', 'x')).rejects.toThrow(/recusou/);
    await expect(withFakeApi({ stop_reason: 'max_tokens', parsed_output: null }).svc.structured(schema, 't', 'x')).rejects.toThrow(/limite/);
  });

  it('recusa entrada grande demais em vez de cortar', async () => {
    const { svc, parse } = withFakeApi({});
    await expect(svc.structured(schema, 't', 'x'.repeat(MAX_INPUT_CHARS + 1))).rejects.toThrow(/grande demais/);
    expect(parse).not.toHaveBeenCalled();
  });
});
