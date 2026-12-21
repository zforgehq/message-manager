import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { z } from 'zod';

// Carrega o .env da raiz (sem sobrescrever variáveis já definidas no ambiente).
const envFile = process.env.MM_ENV_FILE ?? join(__dirname, '..', '.env');
if (existsSync(envFile)) {
  for (const [k, v] of Object.entries(parseEnv(readFileSync(envFile, 'utf8')))) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

/** Provedores de IA disponíveis; cada um tem um adaptador em src/ai/providers. */
export const AI_PROVIDER_IDS = ['claude', 'openai', 'gemini'] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

const bool = (def: 'true' | 'false') => z.string().default(def).transform((v) => v === 'true');
const digits = z.string().regex(/^\d{8,15}$/, 'use só dígitos com DDI, ex.: 5534999998888');

const schema = z.object({
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(3000),
  TZ_DISPLAY: z.string().default('America/Sao_Paulo'),

  DATABASE_URL: z.string().url('DATABASE_URL deve ser uma URL postgres://'),
  DATABASE_SSL: bool('false'),

  /** Chave mestra que cifra os segredos dos acessos da Tessera. Gere com: npx @zforgehq/tessera generate-master-key */
  HMAC_SECRET_CIPHER_KEY: z.string().min(32, 'HMAC_SECRET_CIPHER_KEY precisa de pelo menos 32 caracteres'),
  /** 32 bytes em base64 para cifrar o conteúdo das mensagens no banco. */
  DATA_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'DATA_KEY deve ter 32 bytes em base64 (openssl rand -base64 32)'),

  WA_API_VERSION: z.string().default('v24.0'),
  WA_PHONE_NUMBER_ID: z.string().min(1),
  WA_ACCESS_TOKEN: z.string().min(1),
  WA_APP_SECRET: z.string().min(1),
  WA_VERIFY_TOKEN: z.string().min(16, 'WA_VERIFY_TOKEN precisa de pelo menos 16 caracteres'),
  /** true: não chama a Graph API; só registra no log (para testes locais). */
  WA_DRY_RUN: bool('false'),

  /** Seu número (dono): recebe avisos dos monitores e pode mandar comandos /resumo, /relatorio. */
  OWNER_WA_ID: digits.optional(),
  /** Template aprovado com 1 variável no corpo, usado para avisar o dono fora da janela de 24h. */
  OWNER_NOTIFY_TEMPLATE: z.string().optional(),
  OWNER_NOTIFY_TEMPLATE_LANG: z.string().default('pt_BR'),

  // ---------- IA (resumos e relatórios) ----------
  /** Provedor usado quando o pedido não escolhe outro. */
  AI_PROVIDER: z.enum(AI_PROVIDER_IDS).default('claude'),
  /** Provedor de reserva quando o principal está fora do ar, sem crédito ou sem credencial. */
  AI_FALLBACK_PROVIDER: z.enum(AI_PROVIDER_IDS).optional(),
  /** Teto de tokens de saída por pedido (inclui o raciocínio em OpenAI e Gemini). */
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1024).default(16000),
  /** Teto de caracteres de conversa por pedido; acima disso o pedido é recusado, não cortado. */
  AI_MAX_INPUT_CHARS: z.coerce.number().int().min(1000).default(2_800_000),
  AI_TIMEOUT_SECONDS: z.coerce.number().int().min(10).default(600),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(2),

  /** Anthropic. Sem chave, o SDK tenta ANTHROPIC_AUTH_TOKEN e o perfil do `ant auth login`. */
  ANTHROPIC_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.string().default('claude-opus-5-5'),
  CLAUDE_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),
  /** Se o modelo recusar por política, a API da Anthropic tenta de novo no modelo reserva. */
  CLAUDE_SERVER_FALLBACK: bool('true'),

  /** OpenAI. OPENAI_BASE_URL aceita outro endpoint compatível com a Responses API. */
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().optional(),
  OPENAI_MODEL: z.string().default('gpt-6.2-sol'),
  OPENAI_REASONING_EFFORT: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).default('medium'),

  /** Google Gemini (chave do AI Studio). */
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-helium'),
  GEMINI_THINKING_LEVEL: z.enum(['minimal', 'low', 'medium', 'high', 'xhigh']).default('medium'),

  DISPATCH_PER_MINUTE: z.coerce.number().int().min(1).max(600).default(20),
  DISPATCH_MAX_RECIPIENTS: z.coerce.number().int().min(1).default(100),
  DISPATCH_WORKER_ENABLED: bool('true'),

  MONITOR_WEBHOOK_SECRET: z.string().optional(),
  MONITOR_SILENCE_CHECK_SECONDS: z.coerce.number().int().min(15).default(60),

  RETENTION_DAYS: z.coerce.number().int().min(1).default(90),
  ACCESS_LOG_DAYS: z.coerce.number().int().min(1).default(180),
  MAINTENANCE_ENABLED: bool('true'),
});

export type AppConfig = z.infer<typeof schema>;

let cached: AppConfig | null = null;
export function config(): AppConfig {
  if (!cached) {
    // Linha vazia no .env (FOO=) vale como não definida, para usar o padrão.
    const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
    const r = schema.safeParse(env);
    if (!r.success) {
      const lines = r.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
      throw new Error(`Configuração inválida no .env:\n${lines.join('\n')}`);
    }
    cached = r.data;
  }
  return cached;
}

/** Só para testes. */
export function resetConfigForTests(overrides: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  cached = null;
}
