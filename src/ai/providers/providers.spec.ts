import { ApiError } from '@google/genai';
import OpenAI from 'openai';
import { z } from 'zod';
import { testEnv } from '../../test-env';
import { AiProviderError, AiRequest } from '../ai-provider';
import { GeminiProvider, geminiJsonSchema } from './gemini.provider';
import { OpenAiProvider } from './openai.provider';

const schema = z.object({ resumo: z.string().describe('o resumo'), urgente: z.boolean() });
const req: AiRequest<typeof schema> = { purpose: 'summary', schema, schemaName: 'resultado', system: 'SISTEMA', prompt: 'Resuma.\n<conversas>x</conversas>', maxOutputTokens: 16000 };

function fake<T extends object>(provider: T, client: unknown): T {
  (provider as unknown as { client: unknown }).client = client;
  return provider;
}

async function failure(p: Promise<unknown>): Promise<string> {
  const e = await p.then(() => null, (err: unknown) => err);
  expect(e).toBeInstanceOf(AiProviderError);
  return (e as AiProviderError).failure;
}

describe('OpenAiProvider', () => {
  beforeEach(() => testEnv({ OPENAI_API_KEY: 'sk-teste' }));
  const message = (content: object[]) => [{ type: 'message', content }];

  it('usa a Responses API com Structured Outputs, raciocínio e store desligado', async () => {
    const parse = jest.fn(async () => ({
      status: 'completed', output: message([{ type: 'output_text', text: '{}' }]), output_parsed: { resumo: 'ok', urgente: true },
      model: 'gpt-6-luna', usage: { input_tokens: 7, output_tokens: 2 },
    }));
    const r = await fake(new OpenAiProvider(), { responses: { parse } }).generate(req);
    expect(r).toEqual({ data: { resumo: 'ok', urgente: true }, provider: 'openai', model: 'gpt-6-luna', usage: { inputTokens: 7, outputTokens: 2 } });
    const body = (parse.mock.calls[0] as unknown[])[0] as Record<string, any>;
    expect(body).toMatchObject({ model: 'gpt-6-luna', instructions: 'SISTEMA', input: req.prompt, max_output_tokens: 16000, reasoning: { effort: 'medium' }, store: false });
    expect(body.text.format).toMatchObject({ type: 'json_schema', name: 'resultado', strict: true });
  });

  it('usa o modelo forte no relatório e o modelo do pedido quando informado', async () => {
    testEnv({ OPENAI_API_KEY: 'sk-teste', OPENAI_REPORT_MODEL: 'gpt-6.3-astra' });
    const parse = jest.fn(async () => ({ status: 'completed', output: [], output_parsed: { resumo: 'ok', urgente: false }, model: 'x', usage: {} }));
    const p = fake(new OpenAiProvider(), { responses: { parse } });
    await p.generate({ ...req, purpose: 'report' });
    await p.generate({ ...req, purpose: 'report', model: 'gpt-6-luna' });
    expect(parse.mock.calls.map((c) => ((c as unknown[])[0] as { model: string }).model)).toEqual(['gpt-6.3-astra', 'gpt-6-luna']);
  });

  it('normaliza recusa, filtro de conteúdo, corte e falta de chave', async () => {
    const reply = (r: object) => fake(new OpenAiProvider(), { responses: { parse: async () => r } }).generate(req);
    expect(await failure(reply({ status: 'completed', output: message([{ type: 'refusal', refusal: 'não' }]), output_parsed: null }))).toBe('refused');
    expect(await failure(reply({ status: 'incomplete', incomplete_details: { reason: 'content_filter' }, output: [], output_parsed: null }))).toBe('refused');
    expect(await failure(reply({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [], output_parsed: null }))).toBe('truncated');
    testEnv({ OPENAI_API_KEY: undefined });
    expect(new OpenAiProvider().isConfigured()).toBe(false);
    expect(await failure(new OpenAiProvider().generate(req))).toBe('not_configured');
  });

  it('traduz erros do SDK', async () => {
    const thrower = (e: Error) => fake(new OpenAiProvider(), { responses: { parse: async () => { throw e; } } }).generate(req);
    expect(await failure(thrower(new OpenAI.RateLimitError(429, undefined, 'limite', new Headers())))).toBe('rate_limit');
    expect(await failure(thrower(new OpenAI.AuthenticationError(401, undefined, 'chave', new Headers())))).toBe('auth');
    expect(await failure(thrower(new OpenAI.APIConnectionError({ message: 'sem rede' })))).toBe('connection');
  });
});

describe('GeminiProvider', () => {
  beforeEach(() => testEnv({ GEMINI_API_KEY: 'g-teste' }));
  const response = (extra: object = {}) => ({
    text: JSON.stringify({ resumo: 'ok', urgente: false }),
    candidates: [{ finishReason: 'STOP' }],
    modelVersion: 'gemini-3.5-flash-lite',
    usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4, thoughtsTokenCount: 6 },
    ...extra,
  });

  it('pede JSON com schema, nível de raciocínio e soma o raciocínio na saída', async () => {
    const generateContent = jest.fn(async () => response());
    const r = await fake(new GeminiProvider(), { models: { generateContent } }).generate(req);
    expect(r).toEqual({ data: { resumo: 'ok', urgente: false }, provider: 'gemini', model: 'gemini-3.5-flash-lite', usage: { inputTokens: 9, outputTokens: 10 } });
    const body = (generateContent.mock.calls[0] as unknown[])[0] as Record<string, any>;
    expect(body.model).toBe('gemini-3.5-flash-lite');
    expect(body.contents).toBe(req.prompt);
    expect(body.config).toMatchObject({ systemInstruction: 'SISTEMA', responseMimeType: 'application/json', maxOutputTokens: 16000, thinkingConfig: { thinkingLevel: 'MEDIUM' } });
    expect(body.config.responseJsonSchema).toMatchObject({ type: 'object', required: ['resumo', 'urgente'] });
    expect(body.config.responseJsonSchema).not.toHaveProperty('$schema');
  });

  it('usa o modelo forte no relatório', async () => {
    const generateContent = jest.fn(async () => response());
    await fake(new GeminiProvider(), { models: { generateContent } }).generate({ ...req, purpose: 'report' });
    expect(((generateContent.mock.calls[0] as unknown[])[0] as { model: string }).model).toBe('gemini-helium');
  });

  it('valida o JSON com o schema e normaliza bloqueios e corte', async () => {
    const reply = (r: object) => fake(new GeminiProvider(), { models: { generateContent: async () => r } }).generate(req);
    expect(await failure(reply(response({ promptFeedback: { blockReason: 'SAFETY' }, text: undefined })))).toBe('refused');
    expect(await failure(reply(response({ candidates: [{ finishReason: 'PROHIBITED_CONTENT' }] })))).toBe('refused');
    expect(await failure(reply(response({ candidates: [{ finishReason: 'MAX_TOKENS' }] })))).toBe('truncated');
    expect(await failure(reply(response({ text: '{"resumo": 1}' })))).toBe('invalid_output');
    expect(await failure(reply(response({ text: 'não é json' })))).toBe('invalid_output');
  });

  it('traduz erros da API e de rede', async () => {
    const thrower = (e: Error) => fake(new GeminiProvider(), { models: { generateContent: async () => { throw e; } } }).generate(req);
    expect(await failure(thrower(new ApiError({ message: 'quota', status: 429 })))).toBe('rate_limit');
    expect(await failure(thrower(new ApiError({ message: 'chave', status: 403 })))).toBe('auth');
    expect(await failure(thrower(new ApiError({ message: 'interno', status: 500 })))).toBe('server');
    expect(await failure(thrower(new TypeError('fetch failed')))).toBe('connection');
  });

  it('gera JSON Schema sem a chave $schema', () => {
    expect(geminiJsonSchema(schema)).toEqual(expect.objectContaining({ type: 'object' }));
  });
});
