import { config } from './config';
import { testEnv } from './test-env';

describe('config', () => {
  it('trata variável vazia como não definida', () => {
    testEnv({ AI_FALLBACK_PROVIDER: '', OPENAI_BASE_URL: '', OWNER_WA_ID: '', AI_PROVIDER: '' });
    const c = config();
    expect(c.AI_FALLBACK_PROVIDER).toBeUndefined();
    expect(c.OPENAI_BASE_URL).toBeUndefined();
    expect(c.OWNER_WA_ID).toBeUndefined();
    expect(c.AI_PROVIDER).toBe('openai');
  });

  it('valida o provedor e os níveis de raciocínio', () => {
    testEnv({ AI_PROVIDER: 'claude' });
    expect(() => config()).toThrow(/AI_PROVIDER/);
    testEnv({ GEMINI_THINKING_LEVEL: 'max' });
    expect(() => config()).toThrow(/GEMINI_THINKING_LEVEL/);
  });

  it('padrões de cada provedor', () => {
    testEnv();
    expect(config()).toMatchObject({
      AI_PROVIDER: 'openai',
      OPENAI_MODEL: 'gpt-6-luna', OPENAI_REPORT_MODEL: 'gpt-6.2-sol', GEMINI_MODEL: 'gemini-3.5-flash-lite', GEMINI_REPORT_MODEL: 'gemini-helium',
      OPENAI_REASONING_EFFORT: 'medium', GEMINI_THINKING_LEVEL: 'medium',
    });
  });
});
