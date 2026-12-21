import { resetConfigForTests } from './config';

/** Variáveis que podem vir do ambiente da máquina e mudariam o resultado dos testes. */
const AMBIENT = [
  'AI_PROVIDER', 'AI_FALLBACK_PROVIDER', 'AI_MAX_OUTPUT_TOKENS', 'AI_MAX_INPUT_CHARS', 'AI_TIMEOUT_SECONDS', 'AI_MAX_RETRIES',
  'ANTHROPIC_API_KEY', 'CLAUDE_MODEL', 'CLAUDE_EFFORT', 'CLAUDE_SERVER_FALLBACK',
  'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_MODEL', 'OPENAI_REASONING_EFFORT',
  'GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_THINKING_LEVEL',
];

/** Configuração mínima válida para os testes. */
export function testEnv(overrides: Record<string, string | undefined> = {}) {
  resetConfigForTests({
    ...Object.fromEntries(AMBIENT.map((k) => [k, undefined])),
    MM_ENV_FILE: '/dev/null',
    DATABASE_URL: 'postgres://mm:mm@127.0.0.1:5432/mm',
    HMAC_SECRET_CIPHER_KEY: 'c'.repeat(64),
    DATA_KEY: Buffer.alloc(32, 7).toString('base64'),
    WA_PHONE_NUMBER_ID: '111',
    WA_ACCESS_TOKEN: 'token',
    WA_APP_SECRET: 'segredo-do-app',
    WA_VERIFY_TOKEN: 'verificacao-1234567',
    OWNER_WA_ID: '5534999990000',
    ...overrides,
  });
}
