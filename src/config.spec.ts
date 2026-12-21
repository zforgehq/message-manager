import { config } from './config';
import { testEnv } from './test-env';

describe('config', () => {
  it('trata variável vazia como não definida', () => {
    testEnv({ AI_FALLBACK_PROVIDER: '', OPENAI_BASE_URL: '', OWNER_WA_ID: '', AI_PROVIDER: '' });
    const c = config();
    expect(c.AI_FALLBACK_PROVIDER).toBeUndefined();
    expect(c.OPENAI_BASE_URL).toBeUndefined();
    expect(c.OWNER_WA_ID).toBeUndefined();
    expect(c.AI_PROVIDER).toBe('claude');
  });

  it('valida o provedor e os níveis de raciocínio', () => {
    testEnv({ AI_PROVIDER: 'grok' });
    expect(() => config()).toThrow(/AI_PROVIDER/);
    testEnv({ GEMINI_THINKING_LEVEL: 'max' });
    expect(() => config()).toThrow(/GEMINI_THINKING_LEVEL/);
  });

  it('padrões de cada provedor', () => {
    testEnv();
    expect(config()).toMatchObject({
      AI_PROVIDER: 'claude', CLAUDE_MODEL: 'claude-opus-5-5', OPENAI_MODEL: 'gpt-6.2-sol', GEMINI_MODEL: 'gemini-helium',
      CLAUDE_EFFORT: 'medium', OPENAI_REASONING_EFFORT: 'medium', GEMINI_THINKING_LEVEL: 'medium', CLAUDE_SERVER_FALLBACK: true,
    });
  });
});
